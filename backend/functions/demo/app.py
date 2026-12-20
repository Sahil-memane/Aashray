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

from aashray import scoring
from aashray.authz import allowed
from aashray.claims import create_claim
from aashray.db import get_consistent, query_all, table, utc_now
from aashray.http import ApiError, dispatch, parse_body
from aashray.models import StressBody

LOCK_KEY = "LOCK#demo"
LOCK_SECONDS = 60
WORKERS = 100

DEMO_POINT = {
    "point_id": "demo",
    "name": "Kothrud Demo Hub",
    "lat": 18.5074,
    "lng": 73.8077,
}
DEMO_SHELTER = {
    "shelter_id": "demo",
    "name": "Shivajinagar Demo Shelter",
    "lat": 18.5308,
    "lng": 73.8475,
    "tonight_min_c": 8.0,
}

VIRTUAL_VOLUNTEERS = [
    {"id": "demo-volunteer-0", "name": "Aarav Kulkarni", "area": "Kothrud Depot", "lat": 18.5082, "lng": 73.8091},
    {"id": "demo-volunteer-1", "name": "Priya Deshmukh", "area": "Karve Nagar", "lat": 18.4910, "lng": 73.8165},
    {"id": "demo-volunteer-2", "name": "Rohan Patil", "area": "Deccan Gymkhana", "lat": 18.5158, "lng": 73.8415},
    {"id": "demo-volunteer-3", "name": "Meera Joshi", "area": "Shivajinagar", "lat": 18.5308, "lng": 73.8475},
    {"id": "demo-volunteer-4", "name": "Kabir Sharma", "area": "Baner", "lat": 18.5590, "lng": 73.7868},
    {"id": "demo-volunteer-5", "name": "Ananya Gokhale", "area": "Swargate", "lat": 18.5018, "lng": 73.8636},
    {"id": "demo-volunteer-6", "name": "Vikram Nair", "area": "Aundh", "lat": 18.5580, "lng": 73.8075},
    {"id": "demo-volunteer-7", "name": "Sneha Kale", "area": "Yerwada", "lat": 18.5529, "lng": 73.8797},
    {"id": "demo-volunteer-8", "name": "Dev Malhotra", "area": "Katraj", "lat": 18.4529, "lng": 73.8652},
    {"id": "demo-volunteer-9", "name": "Isha Pawar", "area": "Hadapsar", "lat": 18.5089, "lng": 73.9259},
]


def take_lock(users):
    now = int(time.time())
    try:
        users.put_item(
            Item={"user_id": LOCK_KEY, "expires_at": now + LOCK_SECONDS},
            ConditionExpression="attribute_not_exists(user_id) OR expires_at < :now",
            ExpressionAttributeValues={":now": now},
        )
    except ClientError as error:
        if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise ApiError(429, "DEMO_RUNNING", "A stress test is already running.") from error
        raise


def _profile_metrics(profile: dict, quantity: int, leg_km: float, urg: float) -> dict:
    dist_to_point = scoring.haversine_km(
        profile["lat"], profile["lng"], DEMO_POINT["lat"], DEMO_POINT["lng"]
    )
    total_km = dist_to_point + leg_km
    mins = round(scoring.estimate_minutes(total_km))
    rank_score = round(scoring.score(quantity, urg, mins), 4)
    return {
        "dist_to_point_km": round(dist_to_point, 2),
        "total_trip_km": round(total_km, 2),
        "trip_minutes": max(1, mins),
        "match_score": rank_score,
    }


def run_stress(attempts, users, bundles, requests, claims):
    take_lock(users)
    try:
        suffix = uuid.uuid4().hex[:8]
        bundle_id, request_id = f"b_demo_{suffix}", f"r_demo_{suffix}"
        qty = 5
        bundles.put_item(
            Item={
                "bundle_id": bundle_id,
                "point_id": "demo",
                "item_type": "BLANKET",
                "quantity": qty,
                "status": "AVAILABLE",
                "is_demo": True,
                "version": 1,
                "created_at": utc_now(),
            }
        )
        requests.put_item(
            Item={
                "request_id": request_id,
                "shelter_id": "demo",
                "item_type": "BLANKET",
                "quantity_needed": qty,
                "quantity_committed": 0,
                "quantity_delivered": 0,
                "quantity_remaining": qty,
                "status": "OPEN",
                "is_demo": True,
                "version": 1,
                "created_at": utc_now(),
            }
        )

        leg_km = scoring.haversine_km(
            DEMO_POINT["lat"], DEMO_POINT["lng"], DEMO_SHELTER["lat"], DEMO_SHELTER["lng"]
        )
        cold = scoring.coldness(DEMO_SHELTER["tonight_min_c"])
        urg = scoring.urgency(DEMO_SHELTER["tonight_min_c"])
        base_metrics = [
            _profile_metrics(p, qty, leg_km, urg) for p in VIRTUAL_VOLUNTEERS
        ]
        idem_keys = [str(uuid.uuid4()) for _ in range(attempts)]

        def attempt(i):
            profile = VIRTUAL_VOLUNTEERS[i % len(VIRTUAL_VOLUNTEERS)]
            vol_id = profile["id"] if i < len(VIRTUAL_VOLUNTEERS) else f"demo-volunteer-{i}"
            t0 = time.perf_counter()
            try:
                status, claim = create_claim(
                    vol_id,
                    idem_keys[i],
                    bundle_id,
                    request_id,
                    allow_demo=True,
                    tables=(bundles, requests, claims),
                )
                return {
                    "index": i,
                    "attempt_no": i + 1,
                    "volunteer_id": vol_id,
                    "name": profile["name"],
                    "area": profile["area"],
                    "lat": profile["lat"],
                    "lng": profile["lng"],
                    **base_metrics[i % len(VIRTUAL_VOLUNTEERS)],
                    "idempotency_key": idem_keys[i],
                    "http_status": status,
                    "error_code": "WINNER",
                    "claim_id": claim["claim_id"],
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                }
            except ApiError as error:
                return {
                    "index": i,
                    "attempt_no": i + 1,
                    "volunteer_id": vol_id,
                    "name": profile["name"],
                    "area": profile["area"],
                    "lat": profile["lat"],
                    "lng": profile["lng"],
                    **base_metrics[i % len(VIRTUAL_VOLUNTEERS)],
                    "idempotency_key": idem_keys[i],
                    "http_status": error.status,
                    "error_code": error.code,
                    "claim_id": None,
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                }
            except Exception:
                return {
                    "index": i,
                    "attempt_no": i + 1,
                    "volunteer_id": vol_id,
                    "name": profile["name"],
                    "area": profile["area"],
                    "lat": profile["lat"],
                    "lng": profile["lng"],
                    **base_metrics[i % len(VIRTUAL_VOLUNTEERS)],
                    "idempotency_key": idem_keys[i],
                    "http_status": 500,
                    "error_code": "INTERNAL",
                    "claim_id": None,
                    "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                }

        started = time.perf_counter()
        with ThreadPoolExecutor(max_workers=min(WORKERS, attempts)) as pool:
            results = list(pool.map(attempt, range(attempts)))
        duration_ms = int((time.perf_counter() - started) * 1000)

        winners = [r["claim_id"] for r in results if r["http_status"] == 201]
        rejected = sum(1 for r in results if r["http_status"] == 409)
        throttled = sum(1 for r in results if r["http_status"] == 429)
        errors = len(results) - len(winners) - rejected - throttled

        bundle = get_consistent(bundles, bundle_id=bundle_id)
        req_after = get_consistent(requests, request_id=request_id)
        stored = [
            c
            for c in query_all(
                claims,
                IndexName="request-status-index",
                KeyConditionExpression=Key("request_id").eq(request_id),
            )
            if c["status"] == "CLAIMED"
        ]
        verified = (
            len(winners) == 1
            and len(stored) == 1
            and bundle["status"] == "CLAIMED"
            and bundle.get("active_claim_id") == winners[0] == stored[0]["claim_id"]
        )

        winner_row = next((r for r in results if r["http_status"] == 201), None)
        cohort_rows = list(results[:10])
        if winner_row and winner_row["index"] >= 10:
            cohort_rows = [winner_row] + [r for r in cohort_rows[:9]]

        return {
            "attempts": attempts,
            "winners": len(winners),
            "rejected": rejected,
            "throttled": throttled,
            "errors": errors,
            "claims_stored": len(stored),
            "double_bookings": max(0, len(stored) - 1),
            "verified": verified,
            "duration_ms": duration_ms,
            "ran_at": datetime.now(timezone.utc).isoformat(),
            "demo_bundle": {
                "bundle_id": bundle_id,
                "request_id": request_id,
                "item_type": "BLANKET",
                "quantity": qty,
                "point_name": DEMO_POINT["name"],
                "point_lat": DEMO_POINT["lat"],
                "point_lng": DEMO_POINT["lng"],
                "shelter_name": DEMO_SHELTER["name"],
                "shelter_lat": DEMO_SHELTER["lat"],
                "shelter_lng": DEMO_SHELTER["lng"],
                "tonight_min_c": DEMO_SHELTER["tonight_min_c"],
                "coldness": round(cold, 4),
                "urgency": round(urg, 4),
                "point_to_shelter_km": round(leg_km, 2),
                "final_status": bundle["status"],
                "final_version": int(bundle.get("version", 1)),
                "active_claim_id": bundle.get("active_claim_id"),
                "request_remaining_after": int(req_after.get("quantity_remaining", 0)) if req_after else 0,
            },
            "winner": winner_row,
            "cohort": cohort_rows,
        }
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
    return handle(
        event,
        table("USERS_TABLE"),
        table("BUNDLES_TABLE"),
        table("REQUESTS_TABLE"),
        table("CLAIMS_TABLE"),
    )
