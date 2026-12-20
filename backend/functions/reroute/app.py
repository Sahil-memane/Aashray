"""DynamoDB Streams consumer on Requests: self-healing deliveries (feature F6).

When a shelter lowers its need, quantity_remaining goes negative. This handler fixes that by
walking the request's active claims, newest first:

    CLAIMED   -> release it (bundle available again) and tell the volunteer
    PICKED_UP -> move it to the best other open request, or flag NEEDS_ATTENTION and email the
                 coordinator when nothing fits

Stream events can repeat, so every step re-reads the request and changes a claim only through a
transaction conditional on the claim's current status and version. A repeated event finds
nothing left to do. Destinations are chosen by scoring.py, never by the language model.
"""

import logging

from boto3.dynamodb.conditions import Key

from aashray.claims import _transact, release_claim
from aashray.db import get_consistent, query_all, scan_all, table, utc_now
from aashray.http import ApiError
from aashray.notify import notify, publish_alert
from aashray.scoring import ITEM_NOUN, rank_matches

MAX_STEPS = 25          # hard stop so a bad state can never loop forever
MAX_STALE = 3           # give up on a request after this many lost races in one run
MOVE_CANDIDATES = 5
SYSTEM = {"user_id": "system:reroute", "role": "COORDINATOR"}


class Deps:
    def __init__(self, bundles, requests, claims, shelters, points, notifications, publish=publish_alert):
        self.bundles, self.requests, self.claims = bundles, requests, claims
        self.shelters, self.points, self.notifications, self.publish = shelters, points, notifications, publish

    @property
    def trio(self):
        return (self.bundles, self.requests, self.claims)


def active_claims(deps, request_id):
    items = []
    for status in ("CLAIMED", "PICKED_UP"):
        items += query_all(deps.claims, IndexName="request-status-index",
                           KeyConditionExpression=Key("request_id").eq(request_id) & Key("status").eq(status))
    return sorted((c for c in items if not c.get("is_demo")), key=lambda c: c["created_at"], reverse=True)


def tell(deps, claim, kind, message, **extra):
    try:
        notify(deps.notifications, claim["volunteer_id"], kind, message, claim["claim_id"], **extra)
    except Exception:
        logging.exception("Could not notify %s", claim["volunteer_id"])


def label(claim):
    return f"{claim['quantity']} {ITEM_NOUN.get(claim['item_type'], 'items')}"


def shelter_name(deps, shelter_id):
    found = get_consistent(deps.shelters, shelter_id=shelter_id)
    return found["name"] if found else "the shelter"


def release_unpicked(deps, claim):
    try:
        release_claim(claim["claim_id"], SYSTEM, "Shelter need dropped", tables=deps.trio, backoff=0.01)
    except ApiError:
        return "stale"  # the volunteer picked it up, or someone released it, a moment ago
    tell(deps, claim, "RELEASED",
         f"Your claim of {label(claim)} for {shelter_name(deps, claim['shelter_id'])} was cancelled because "
         f"the shelter's need dropped. The bundle is available again.")
    return "released"


def move_picked_up(deps, claim, old_request):
    """Try the best other open request. True moved, False nothing fits, None the claim changed."""
    bundle = {"bundle_id": claim["bundle_id"], "point_id": claim["point_id"],
              "item_type": claim["item_type"], "quantity": claim["quantity"]}
    open_requests = [r for r in query_all(deps.requests, IndexName="status-created-index",
                                          KeyConditionExpression=Key("status").eq("OPEN"))
                     if not r.get("is_demo") and r["request_id"] != old_request["request_id"]]
    ranked = rank_matches([bundle], open_requests, scan_all(deps.shelters), scan_all(deps.points),
                          limit=MOVE_CANDIDATES)
    qty = int(claim["quantity"])
    for choice in ranked:
        reason = f"Original shelter no longer needed this. Redirected: {choice['reason']}"
        items = [
            {"Update": {"TableName": deps.claims.name, "Key": {"claim_id": claim["claim_id"]},
                "UpdateExpression": "SET request_id = :new, shelter_id = :sh, reroute_reason = :why, "
                                    "rerouted_at = :now ADD #v :one",
                "ConditionExpression": "#s = :picked AND #v = :ver AND request_id = :old",
                "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
                "ExpressionAttributeValues": {":new": choice["request_id"], ":sh": choice["shelter_id"],
                                              ":why": reason, ":now": utc_now(), ":picked": "PICKED_UP",
                                              ":ver": claim["version"], ":old": old_request["request_id"],
                                              ":one": 1}}},
            {"Update": {"TableName": deps.requests.name, "Key": {"request_id": old_request["request_id"]},
                "UpdateExpression": "SET quantity_remaining = quantity_remaining + :q, "
                                    "quantity_committed = quantity_committed - :q ADD #v :one",
                "ConditionExpression": "quantity_committed >= :q",
                "ExpressionAttributeNames": {"#v": "version"},
                "ExpressionAttributeValues": {":q": qty, ":one": 1}}},
            {"Update": {"TableName": deps.requests.name, "Key": {"request_id": choice["request_id"]},
                "UpdateExpression": "SET quantity_remaining = quantity_remaining - :q, "
                                    "quantity_committed = quantity_committed + :q ADD #v :one",
                "ConditionExpression": "#s = :open AND quantity_remaining >= :q",
                "ExpressionAttributeNames": {"#s": "status", "#v": "version"},
                "ExpressionAttributeValues": {":q": qty, ":open": "OPEN", ":one": 1}}},
        ]
        codes = _transact(items, backoff=0.01)
        if codes is None:
            tell(deps, claim, "REROUTE",
                 f"New destination: deliver {label(claim)} to {choice['shelter_name']} instead. "
                 f"{shelter_name(deps, claim['shelter_id'])} no longer needs it. "
                 f"Your handoff code stays the same; the new caretaker has it.", can_decline=True)
            return True
        if codes[0:1] == ["ConditionalCheckFailed"] or codes[1:2] == ["ConditionalCheckFailed"]:
            return None  # the claim or the old request changed under us: re-read
        # the candidate filled up meanwhile: try the next one
    return False


def flag_for_coordinator(deps, claim):
    try:
        deps.claims.update_item(
            Key={"claim_id": claim["claim_id"]},
            UpdateExpression="SET #s = :flag, flagged_at = :now, reroute_reason = :why ADD #v :one",
            ConditionExpression="#s = :picked AND #v = :ver",
            ExpressionAttributeNames={"#s": "status", "#v": "version"},
            ExpressionAttributeValues={":flag": "NEEDS_ATTENTION", ":picked": "PICKED_UP", ":ver": claim["version"],
                                       ":now": utc_now(), ":one": 1,
                                       ":why": "Shelter need dropped and no other shelter can take this load"})
    except deps.claims.meta.client.exceptions.ConditionalCheckFailedException:
        return "stale"
    name = shelter_name(deps, claim["shelter_id"])
    tell(deps, claim, "REROUTE",
         f"{name} no longer needs {label(claim)} and no other shelter can take it right now. "
         f"Keep the items safe. A coordinator will contact you.")
    deps.publish(
        "Aashray: delivery needs attention",
        f"A volunteer has picked up {label(claim)} for {name}, but the shelter's need dropped and no other "
        f"open request can take the load. Claim {claim['claim_id']} is flagged NEEDS_ATTENTION. "
        f"Open the coordinator Exceptions tab to arrange the return.")
    return "flagged"


def reroute_request(request_id, deps):
    """Fix one request until its remaining need is no longer negative. Returns counts."""
    done = {"released": 0, "moved": 0, "flagged": 0, "stale": 0}
    for _ in range(MAX_STEPS):
        request = get_consistent(deps.requests, request_id=request_id)  # never trust the event alone
        if not request or request.get("is_demo") or int(request["quantity_remaining"]) >= 0:
            break
        claims = active_claims(deps, request_id)
        if not claims:
            break
        claim = claims[0]  # newest first
        if claim["status"] == "CLAIMED":
            outcome = release_unpicked(deps, claim)
        else:
            moved = move_picked_up(deps, claim, request)
            outcome = "stale" if moved is None else "moved" if moved else flag_for_coordinator(deps, claim)
        done[outcome] += 1
        if done["stale"] >= MAX_STALE:
            break
    return done


def request_ids(event):
    return sorted({r["dynamodb"]["Keys"]["request_id"]["S"] for r in event.get("Records", [])
                   if r.get("eventName") in ("INSERT", "MODIFY")})


def handler(event, context):
    deps = Deps(table("BUNDLES_TABLE"), table("REQUESTS_TABLE"), table("CLAIMS_TABLE"),
                table("SHELTERS_TABLE"), table("COLLECTION_POINTS_TABLE"), table("NOTIFICATIONS_TABLE"))
    results = {rid: reroute_request(rid, deps) for rid in request_ids(event)}
    print({"reroute": results})
    return results
