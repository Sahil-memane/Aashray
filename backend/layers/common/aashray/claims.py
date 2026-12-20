"""Race-proof claim logic (Phase 4).

One DynamoDB transaction moves the bundle to CLAIMED, stores the claim and reduces the
request's remaining need. Any condition that fails cancels all three writes.

The cancellation reasons are read by position, so the item order below is a contract:
0 = bundle, 1 = claim, 2 = request. Later phases must APPEND items (never insert).
"""

import hmac
import os
import random
import time
import uuid
from datetime import datetime, timedelta, timezone

from aashray import db, inventory, planner
from aashray.http import ApiError

MAX_CODE_ATTEMPTS = 5

MAX_ATTEMPTS = 6
CLAIM_TTL_HOURS = 2


def claim_id_for(volunteer_id: str, idem_key: str) -> str:
    """Same volunteer and key always map to the same claim, which makes retries safe."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"{volunteer_id}:{idem_key}"))


def public_claim(claim: dict, role: str) -> dict:
    """Only coordinators may see the 4-digit handoff code."""
    if role == "COORDINATOR":
        return claim
    return {k: v for k, v in claim.items() if k != "handoff_code"}


def create_claim(volunteer_id, idem_key, bundle_id, request_id, *, allow_demo=False,
                 backoff=0.05, tables=None, inv_tables=None):
    """Return (200, claim) for a replay or (201, claim) for a new claim. Raises ApiError."""
    bundles, requests, claims = tables or (
        db.table("BUNDLES_TABLE"), db.table("REQUESTS_TABLE"), db.table("CLAIMS_TABLE"))
    client = db.get_ddb().meta.client
    claim_id = claim_id_for(volunteer_id, idem_key)

    def replay():
        old = db.get_consistent(claims, claim_id=claim_id)
        if old and (old["bundle_id"], old["request_id"]) != (bundle_id, request_id):
            raise ApiError(422, "KEY_REUSED", "This Idempotency-Key was used for a different claim.")
        return old

    if old := replay():
        return 200, old

    bundle = db.get_consistent(bundles, bundle_id=bundle_id)
    req = db.get_consistent(requests, request_id=request_id)
    if not bundle or not req or (bundle.get("is_demo") and not allow_demo):
        raise ApiError(404, "NOT_FOUND", "Bundle or request not found.")
    if bundle["item_type"] != req["item_type"]:
        raise ApiError(422, "ITEM_MISMATCH", "Bundle and request are different item types.")

    now = datetime.now(timezone.utc)
    qty = int(bundle["quantity"])  # never edited after creation
    claim = {
        "claim_id": claim_id, "bundle_id": bundle_id, "request_id": request_id,
        "volunteer_id": volunteer_id, "quantity": qty, "status": "CLAIMED",
        "handoff_code": f"{random.SystemRandom().randrange(10000):04d}",
        "failed_code_attempts": 0, "version": 1, "created_at": now.isoformat(),
        "item_type": bundle["item_type"], "point_id": bundle["point_id"],
        "shelter_id": req["shelter_id"], "is_demo": bool(bundle.get("is_demo")),
        "expires_at": (now + timedelta(hours=CLAIM_TTL_HOURS)).isoformat(),
    }
    items = [
        {"Update": {  # 0: bundle must still be AVAILABLE
            "TableName": bundles.name, "Key": {"bundle_id": bundle_id},
            "UpdateExpression": "SET #s = :claimed, active_claim_id = :c ADD #v :one",
            "ConditionExpression": "#s = :available",
            "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
            "ExpressionAttributeValues": {":claimed": "CLAIMED", ":available": "AVAILABLE",
                                          ":c": claim_id, ":one": 1}}},
        {"Put": {  # 1: the claim ID must be new
            "TableName": claims.name, "Item": claim,
            "ConditionExpression": "attribute_not_exists(claim_id)"}},
        {"Update": {  # 2: request must be open and still need at least qty
            "TableName": requests.name, "Key": {"request_id": request_id},
            "UpdateExpression": "SET quantity_remaining = quantity_remaining - :q, "
                                "quantity_committed = quantity_committed + :q ADD #v :one",
            "ConditionExpression": "#s = :open AND quantity_remaining >= :q",
            "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
            "ExpressionAttributeValues": {":q": qty, ":open": "OPEN", ":one": 1}}},
    ]
    inventory.append_ops(
        items,
        point_id=bundle["point_id"],
        item_type=bundle["item_type"],
        qty=qty,
        src="available",
        dst="reserved",
        event_type="CLAIMED",
        actor=volunteer_id,
        bundle_id=bundle_id,
        claim_id=claim_id,
        is_demo=bool(bundle.get("is_demo")),
        inv_tables=inv_tables,
    )
    for attempt in range(MAX_ATTEMPTS):
        try:
            client.transact_write_items(TransactItems=items)
            return 201, claim
        except client.exceptions.TransactionCanceledException as error:
            codes = [r.get("Code") for r in error.response.get("CancellationReasons", [])]
            if old := replay():
                return 200, old
            if codes[0:1] == ["ConditionalCheckFailed"]:
                raise ApiError(409, "BUNDLE_TAKEN", "Someone just claimed this bundle.")
            if codes[2:3] == ["ConditionalCheckFailed"]:
                raise ApiError(409, "NEED_ALREADY_MET", "This shelter's need is already covered.")
            if "TransactionConflict" not in codes:
                raise
            time.sleep(random.uniform(0, backoff * 2 ** attempt))
    raise ApiError(429, "THROTTLED", "Too many people are claiming right now. Try again.")


# ---------------------------------------------------------------------------------------------
# Phase 5: pickup, delivery, release. Every status change is conditional on the status it expects,
# so a repeated or racing call changes nothing.
# ---------------------------------------------------------------------------------------------

def _tables(tables):
    return tables or (db.table("BUNDLES_TABLE"), db.table("REQUESTS_TABLE"), db.table("CLAIMS_TABLE"))


def _transact(items, backoff=0.05):
    """Return None on success, or the cancellation codes when a condition failed."""
    client = db.get_ddb().meta.client
    for attempt in range(MAX_ATTEMPTS):
        try:
            client.transact_write_items(TransactItems=items)
            return None
        except client.exceptions.TransactionCanceledException as error:
            codes = [r.get("Code") for r in error.response.get("CancellationReasons", [])]
            if "ConditionalCheckFailed" in codes:
                return codes
            if "TransactionConflict" not in codes:
                raise
            time.sleep(random.uniform(0, backoff * 2 ** attempt))
    raise ApiError(429, "THROTTLED", "The system is busy. Try again.")


def _invalid(message="This claim is not in a state that allows that action."):
    return ApiError(409, "INVALID_STATE", message)


def pickup_claim(claim_id, caller_id, *, tables=None, backoff=0.05, inv_tables=None):
    bundles, _requests, claims = _tables(tables)
    claim = db.get_consistent(claims, claim_id=claim_id)
    if not claim:
        raise ApiError(404, "NOT_FOUND", "Claim not found.")
    items = [
        {"Update": {"TableName": claims.name, "Key": {"claim_id": claim_id},
            "UpdateExpression": "SET #s = :picked ADD #v :one",
            "ConditionExpression": "#s = :claimed AND volunteer_id = :vol",
            "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
            "ExpressionAttributeValues": {":picked": "PICKED_UP", ":claimed": "CLAIMED",
                                          ":vol": caller_id, ":one": 1}}},
        {"Update": {"TableName": bundles.name, "Key": {"bundle_id": claim["bundle_id"]},
            "UpdateExpression": "SET #s = :picked ADD #v :one",
            "ConditionExpression": "#s = :claimed AND active_claim_id = :cid",
            "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
            "ExpressionAttributeValues": {":picked": "PICKED_UP", ":claimed": "CLAIMED",
                                          ":cid": claim_id, ":one": 1}}},
    ]
    inventory.append_ops(
        items,
        point_id=claim["point_id"],
        item_type=claim["item_type"],
        qty=int(claim["quantity"]),
        src="reserved",
        dst="in_transit",
        event_type="PICKED_UP",
        actor=caller_id,
        bundle_id=claim["bundle_id"],
        claim_id=claim_id,
        is_demo=bool(claim.get("is_demo")),
        inv_tables=inv_tables,
    )
    if _transact(items, backoff):
        raise _invalid("This claim cannot be picked up (already picked up, released or not yours).")
    return db.get_consistent(claims, claim_id=claim_id)


def _wrong_code(claims, claim_id):
    """Count a wrong guess atomically. Lock out at MAX_CODE_ATTEMPTS."""
    try:
        attempts = int(claims.update_item(
            Key={"claim_id": claim_id}, UpdateExpression="ADD failed_code_attempts :one",
            ConditionExpression="#s = :picked AND failed_code_attempts < :max",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={":one": 1, ":picked": "PICKED_UP", ":max": MAX_CODE_ATTEMPTS},
            ReturnValues="UPDATED_NEW")["Attributes"]["failed_code_attempts"])
    except claims.meta.client.exceptions.ConditionalCheckFailedException:
        fresh = db.get_consistent(claims, claim_id=claim_id)
        if fresh and int(fresh["failed_code_attempts"]) >= MAX_CODE_ATTEMPTS:
            raise ApiError(423, "CODE_LOCKED", "Too many wrong codes. Ask the coordinator for help.")
        raise _invalid()
    if attempts >= MAX_CODE_ATTEMPTS:
        raise ApiError(423, "CODE_LOCKED", "Too many wrong codes. Ask the coordinator for help.")
    raise ApiError(422, "WRONG_CODE", f"Wrong code. {MAX_CODE_ATTEMPTS - attempts} attempts left.")


def deliver_claim(claim_id, caller_id, code, *, tables=None, backoff=0.05, inv_tables=None, shelters_tbl=None):
    bundles, requests, claims = _tables(tables)
    for _ in range(4):
        claim = db.get_consistent(claims, claim_id=claim_id)
        if not claim:
            raise ApiError(404, "NOT_FOUND", "Claim not found.")
        if claim["status"] != "PICKED_UP":
            raise _invalid("Mark the claim as picked up before delivering.")
        if int(claim["failed_code_attempts"]) >= MAX_CODE_ATTEMPTS:
            raise ApiError(423, "CODE_LOCKED", "Too many wrong codes. Ask the coordinator for help.")
        if not hmac.compare_digest(str(claim["handoff_code"]), code):
            _wrong_code(claims, claim_id)  # always raises
        req = db.get_consistent(requests, request_id=claim["request_id"])
        qty = int(claim["quantity"])
        delivered = int(req["quantity_delivered"]) + qty
        status = ("FULFILLED" if delivered >= int(req["quantity_needed"]) and req["status"] != "CANCELLED"
                  else req["status"])
        items = [
            {"Update": {"TableName": claims.name, "Key": {"claim_id": claim_id},
                "UpdateExpression": "SET #s = :done ADD #v :one",
                "ConditionExpression": "#s = :picked AND handoff_code = :code AND volunteer_id = :vol "
                                       "AND failed_code_attempts < :max",
                "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
                "ExpressionAttributeValues": {":done": "DELIVERED", ":picked": "PICKED_UP", ":code": code,
                                              ":vol": caller_id, ":max": MAX_CODE_ATTEMPTS, ":one": 1}}},
            {"Update": {"TableName": bundles.name, "Key": {"bundle_id": claim["bundle_id"]},
                "UpdateExpression": "SET #s = :done ADD #v :one",
                "ConditionExpression": "#s = :picked AND active_claim_id = :cid",
                "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
                "ExpressionAttributeValues": {":done": "DELIVERED", ":picked": "PICKED_UP",
                                              ":cid": claim_id, ":one": 1}}},
            {"Update": {"TableName": requests.name, "Key": {"request_id": claim["request_id"]},
                "UpdateExpression": "SET quantity_committed = quantity_committed - :q, "
                                    "quantity_delivered = :d, #s = :st ADD #v :one",
                "ConditionExpression": "#v = :ver AND quantity_committed >= :q",
                "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
                "ExpressionAttributeValues": {":q": qty, ":d": delivered, ":st": status,
                                              ":ver": req["version"], ":one": 1}}},
        ]
        inventory.append_ops(
            items,
            point_id=claim["point_id"],
            item_type=claim["item_type"],
            qty=qty,
            src="in_transit",
            dst="delivered",
            event_type="DELIVERED",
            actor=caller_id,
            bundle_id=claim["bundle_id"],
            claim_id=claim_id,
            is_demo=bool(claim.get("is_demo")),
            inv_tables=inv_tables,
        )
        sh_name = (
            shelters_tbl.name
            if shelters_tbl is not None and hasattr(shelters_tbl, "name")
            else shelters_tbl or os.environ.get("SHELTERS_TABLE")
        )
        if sh_name and not claim.get("is_demo"):
            items.append({
                "Update": {
                    "TableName": sh_name,
                    "Key": {"shelter_id": claim["shelter_id"]},
                    "UpdateExpression": "SET last_served_date = :d",
                    "ExpressionAttributeValues": {":d": planner.ist_today()},
                }
            })
        codes = _transact(items, backoff)
        if codes is None:
            return db.get_consistent(claims, claim_id=claim_id)
        if codes[2:3] != ["ConditionalCheckFailed"] or "ConditionalCheckFailed" in codes[:2]:
            raise _invalid("This delivery was already completed or changed.")
        # Only the request changed underneath us (for example a shelter edit): re-read and retry.
    raise ApiError(429, "THROTTLED", "The system is busy. Try again.")


def release_claim(claim_id, caller, reason=None, *, tables=None, backoff=0.05, inv_tables=None):
    """Volunteer or coordinator frees a CLAIMED bundle. After pickup a volunteer can only flag the
    claim NEEDS_ATTENTION, and a coordinator returns it once the bundle is back."""
    bundles, requests, claims = _tables(tables)
    claim = db.get_consistent(claims, claim_id=claim_id)
    if not claim:
        raise ApiError(404, "NOT_FOUND", "Claim not found.")
    is_owner = claim["volunteer_id"] == caller["user_id"]
    is_coordinator = caller["role"] == "COORDINATOR"
    status, now = claim["status"], db.utc_now()
    note = (reason or "").strip()

    if status == "PICKED_UP" and is_owner:
        sets = "SET #s = :flag, flagged_at = :now" + (", reroute_reason = :why" if note else "")
        values = {":flag": "NEEDS_ATTENTION", ":picked": "PICKED_UP", ":vol": caller["user_id"],
                  ":now": now, ":one": 1, **({":why": note} if note else {})}
        try:
            claims.update_item(
                Key={"claim_id": claim_id}, UpdateExpression=f"{sets} ADD #v :one",
                ConditionExpression="#s = :picked AND volunteer_id = :vol",
                ExpressionAttributeNames={"#s": "status", "#v": "version"}, ExpressionAttributeValues=values)
        except claims.meta.client.exceptions.ConditionalCheckFailedException:
            raise _invalid()
        return db.get_consistent(claims, claim_id=claim_id)

    if status == "CLAIMED" and (is_owner or is_coordinator):
        bundle_from = "CLAIMED"
        inv_src, inv_event = "reserved", "RELEASED"
    elif status == "NEEDS_ATTENTION" and is_coordinator:
        bundle_from = "PICKED_UP"
        inv_src, inv_event = "in_transit", "RETURNED"
    else:
        raise _invalid("This claim cannot be released in its current state.")

    qty = int(claim["quantity"])
    sets = "SET #s = :released, released_at = :now" + (", reroute_reason = :why" if note else "")
    items = [
        {"Update": {"TableName": claims.name, "Key": {"claim_id": claim_id},
            "UpdateExpression": f"{sets} ADD #v :one",
            "ConditionExpression": "#s = :from",
            "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
            "ExpressionAttributeValues": {":released": "RELEASED", ":from": status, ":now": now,
                                          ":one": 1, **({":why": note} if note else {})}}},
        {"Update": {"TableName": bundles.name, "Key": {"bundle_id": claim["bundle_id"]},
            "UpdateExpression": "SET #s = :avail REMOVE active_claim_id ADD #v :one",
            "ConditionExpression": "#s = :from AND active_claim_id = :cid",
            "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
            "ExpressionAttributeValues": {":avail": "AVAILABLE", ":from": bundle_from,
                                          ":cid": claim_id, ":one": 1}}},
        {"Update": {"TableName": requests.name, "Key": {"request_id": claim["request_id"]},
            "UpdateExpression": "SET quantity_remaining = quantity_remaining + :q, "
                                "quantity_committed = quantity_committed - :q ADD #v :one",
            "ConditionExpression": "quantity_committed >= :q",
            "ExpressionAttributeNames": {"#v": "version"},
            "ExpressionAttributeValues": {":q": qty, ":one": 1}}},
    ]
    inventory.append_ops(
        items,
        point_id=claim["point_id"],
        item_type=claim["item_type"],
        qty=qty,
        src=inv_src,
        dst="available",
        event_type=inv_event,
        actor=caller["user_id"],
        bundle_id=claim["bundle_id"],
        claim_id=claim_id,
        is_demo=bool(claim.get("is_demo")),
        inv_tables=inv_tables,
    )
    if _transact(items, backoff):
        raise _invalid()
    return db.get_consistent(claims, claim_id=claim_id)
