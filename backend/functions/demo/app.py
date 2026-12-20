"""POST /demo/stress ("Break it"): many competing claims on one demo bundle, one winner.

Runs inside one Lambda with up to 100 threads, so report it as "N attempts", not "N users".
Demo records are flagged is_demo and never appear in normal lists or matches.
"""

import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from aashray.authz import allowed
from aashray.claims import create_claim
from aashray.db import get_consistent, query_all, table, utc_now
from aashray.http import ApiError, dispatch, parse_body
from aashray.models import StressBody

LOCK_KEY = "LOCK#demo"
LOCK_SECONDS = 60
WORKERS = 100


def take_lock(users):
    now = int(time.time())
    try:
        users.put_item(
            Item={"user_id": LOCK_KEY, "expires_at": now + LOCK_SECONDS},
            ConditionExpression="attribute_not_exists(user_id) OR expires_at < :now",
            ExpressionAttributeValues={":now": now})
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise ApiError(429, "DEMO_RUNNING", "A stress test is already running.") from error
        raise


def run_stress(attempts, users, bundles, requests, claims):
    take_lock(users)
    try:
        suffix = uuid.uuid4().hex[:8]
        bundle_id, request_id = f"b_demo_{suffix}", f"r_demo_{suffix}"
        bundles.put_item(Item={
            "bundle_id": bundle_id, "point_id": "demo", "item_type": "BLANKET", "quantity": 5,
            "status": "AVAILABLE", "is_demo": True, "version": 1, "created_at": utc_now()})
        requests.put_item(Item={
            "request_id": request_id, "shelter_id": "demo", "item_type": "BLANKET",
            "quantity_needed": 5, "quantity_committed": 0, "quantity_delivered": 0,
            "quantity_remaining": 5, "status": "OPEN", "is_demo": True, "version": 1,
            "created_at": utc_now()})

        def attempt(i):
            try:
                status, claim = create_claim(f"demo-volunteer-{i}", str(uuid.uuid4()), bundle_id,
                                             request_id, allow_demo=True,
                                             tables=(bundles, requests, claims))
                return status, claim["claim_id"]
            except ApiError as error:
                return error.status, None
            except Exception:
                return 500, None

        started = time.perf_counter()
        with ThreadPoolExecutor(max_workers=min(WORKERS, attempts)) as pool:
            results = list(pool.map(attempt, range(attempts)))
        duration_ms = int((time.perf_counter() - started) * 1000)

        winners = [claim_id for status, claim_id in results if status == 201]
        rejected = sum(1 for status, _ in results if status == 409)
        throttled = sum(1 for status, _ in results if status == 429)
        errors = len(results) - len(winners) - rejected - throttled

        bundle = get_consistent(bundles, bundle_id=bundle_id)
        stored = [c for c in query_all(claims, IndexName="request-status-index",
                                       KeyConditionExpression=Key("request_id").eq(request_id))
                  if c["status"] == "CLAIMED"]
        verified = (len(winners) == 1 and len(stored) == 1 and bundle["status"] == "CLAIMED"
                    and bundle.get("active_claim_id") == winners[0] == stored[0]["claim_id"])
        return {"attempts": attempts, "winners": len(winners), "rejected": rejected,
                "throttled": throttled, "errors": errors, "claims_stored": len(stored),
                "double_bookings": max(0, len(stored) - 1), "verified": verified,
                "duration_ms": duration_ms, "ran_at": datetime.now(timezone.utc).isoformat()}
    finally:
        users.delete_item(Key={"user_id": LOCK_KEY})


def handle(event, users, bundles, requests, claims):
    def stress(request, caller):
        if not allowed(caller, "runStress", "Demo", "stress"):
            raise ApiError(403, "FORBIDDEN", "Coordinator access required.")
        body = parse_body(request, StressBody)
        return run_stress(body.attempts, users, bundles, requests, claims)

    return dispatch(event, users, {"POST /demo/stress": stress})


def handler(event, context):
    return handle(event, table("USERS_TABLE"), table("BUNDLES_TABLE"),
                  table("REQUESTS_TABLE"), table("CLAIMS_TABLE"))
