"""Live Map and Volunteer Location endpoints (Phase 9).

- GET /map returns collection point availability, shelter shortfalls/coldness colors, and
  role-filtered active volunteer positions (<= 2 minutes old, active deliveries only).
- POST /claims/{id}/location stores the volunteer's opt-in last position with a 10-minute TTL
  and 15-second rate limit while the claim is CLAIMED or PICKED_UP.
"""

import time
from collections import defaultdict
from datetime import datetime, timezone

from boto3.dynamodb.conditions import Key

from aashray import scoring
from aashray.authz import allowed
from aashray.db import get_consistent, query_all, scan_all, table, to_decimal
from aashray.http import ApiError, dispatch, parse_body
from aashray.models import ShareLocationBody

ACTIVE_LOCATION_MAX_AGE_SECONDS = 120
MIN_LOCATION_INTERVAL_SECONDS = 15
LOCATION_TTL_SECONDS = 600


def _parse_iso(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def handle(event, users, points, shelters, inventory_tbl, requests, claims, locations):
    def get_map(_request, caller):
        if not allowed(caller, "viewMap", "Map", "live"):
            raise ApiError(403, "FORBIDDEN", "Not allowed to view the map.")

        now = datetime.now(timezone.utc)
        active_points = [p for p in scan_all(points) if p.get("active", True)]
        active_shelters = [s for s in scan_all(shelters) if s.get("active", True)]
        inv_rows = scan_all(inventory_tbl)
        open_reqs = [
            r
            for r in query_all(
                requests,
                IndexName="status-created-index",
                KeyConditionExpression=Key("status").eq("OPEN"),
            )
            if not r.get("is_demo")
        ]

        inv_by_point: dict[str, dict[str, int]] = defaultdict(dict)
        for row in inv_rows:
            avail = int(row.get("available", 0))
            if avail > 0:
                inv_by_point[row["point_id"]][row["item_type"]] = avail

        reqs_by_shelter: dict[str, list[dict]] = defaultdict(list)
        for req in open_reqs:
            if int(req.get("quantity_remaining", 0)) > 0:
                reqs_by_shelter[req["shelter_id"]].append(req)

        point_map = {}
        for p in active_points:
            breakdown = inv_by_point.get(p["point_id"], {})
            entry = {
                "point_id": p["point_id"],
                "name": p["name"],
                "address": p["address"],
                "city": p["city"],
                "lat": float(p["lat"]),
                "lng": float(p["lng"]),
                "available_units": sum(breakdown.values()),
                "breakdown": breakdown,
            }
            point_map[p["point_id"]] = entry

        shelter_map = {}
        for s in active_shelters:
            sh_reqs = reqs_by_shelter.get(s["shelter_id"], [])
            items_needed: dict[str, int] = defaultdict(int)
            for req in sh_reqs:
                items_needed[req["item_type"]] += int(req["quantity_remaining"])
            shortfall = sum(items_needed.values())
            temp = float(s["tonight_min_c"]) if s.get("tonight_min_c") is not None else None
            cold = scoring.coldness(temp)
            color = "red" if (shortfall > 0 and cold >= 0.5) else "amber" if shortfall > 0 else "green"
            entry = {
                "shelter_id": s["shelter_id"],
                "name": s["name"],
                "address": s["address"],
                "city": s["city"],
                "lat": float(s["lat"]),
                "lng": float(s["lng"]),
                "tonight_min_c": temp,
                "shortfall": shortfall,
                "items_needed": dict(items_needed),
                "urgency_color": color,
            }
            shelter_map[s["shelter_id"]] = entry

        volunteers = []
        role = caller["role"]
        if role in ("COORDINATOR", "SHELTER"):
            for loc in scan_all(locations):
                updated = _parse_iso(loc.get("updated_at"))
                if not updated:
                    continue
                age = (now - updated).total_seconds()
                if age < -5 or age > ACTIVE_LOCATION_MAX_AGE_SECONDS:
                    continue
                claim = get_consistent(claims, claim_id=loc["claim_id"])
                if not claim or claim.get("is_demo") or claim["status"] not in ("CLAIMED", "PICKED_UP"):
                    continue
                if role == "SHELTER" and claim["shelter_id"] != caller.get("shelter_id"):
                    continue
                sh = shelter_map.get(claim["shelter_id"])
                pt = point_map.get(claim["point_id"])
                volunteers.append({
                    "claim_id": claim["claim_id"],
                    "shelter_id": claim["shelter_id"],
                    "shelter_name": sh["name"] if sh else claim["shelter_id"],
                    "point_id": claim["point_id"],
                    "point_name": pt["name"] if pt else claim["point_id"],
                    "item_type": claim["item_type"],
                    "quantity": int(claim["quantity"]),
                    "status": claim["status"],
                    "lat": float(loc["lat"]),
                    "lng": float(loc["lng"]),
                    "updated_at": loc["updated_at"],
                    "age_seconds": max(0, int(age)),
                })

        points_out = sorted(point_map.values(), key=lambda x: x["name"].lower())
        shelters_out = sorted(shelter_map.values(), key=lambda x: (-x["shortfall"], x["name"].lower()))
        return {
            "points": points_out,
            "shelters": shelters_out,
            "volunteers": volunteers,
        }

    def share_location(request, caller):
        claim_id = (request.get("pathParameters") or {}).get("id")
        if not claim_id:
            raise ApiError(400, "VALIDATION_ERROR", "Missing claim ID.")
        body = parse_body(request, ShareLocationBody)
        claim = get_consistent(claims, claim_id=claim_id)
        if not claim:
            raise ApiError(404, "NOT_FOUND", "Claim not found.")
        if not allowed(caller, "shareLocation", "Claim", claim_id, {"volunteer_id": claim["volunteer_id"]}):
            raise ApiError(403, "FORBIDDEN", "Only the claiming volunteer can share this delivery location.")
        if claim["volunteer_id"] != caller["user_id"]:
            raise ApiError(403, "FORBIDDEN", "Only the claiming volunteer can share this delivery location.")
        if claim["status"] not in ("CLAIMED", "PICKED_UP"):
            raise ApiError(409, "INVALID_STATE", "Location can only be shared during an active delivery.")

        now = datetime.now(timezone.utc)
        existing = get_consistent(locations, claim_id=claim_id)
        if existing:
            prev_dt = _parse_iso(existing.get("updated_at"))
            if prev_dt and (now - prev_dt).total_seconds() < MIN_LOCATION_INTERVAL_SECONDS:
                raise ApiError(429, "RATE_LIMITED", "Wait at least 15 seconds between location updates.")

        locations.put_item(
            Item={
                "claim_id": claim_id,
                "volunteer_id": caller["user_id"],
                "lat": to_decimal(body.lat),
                "lng": to_decimal(body.lng),
                "updated_at": now.isoformat(),
                "ttl": int(time.time()) + LOCATION_TTL_SECONDS,
            }
        )
        return 204, None

    return dispatch(
        event,
        users,
        {
            "GET /map": get_map,
            "POST /claims/{id}/location": share_location,
        },
    )


def handler(event, context):
    return handle(
        event,
        table("USERS_TABLE"),
        table("COLLECTION_POINTS_TABLE"),
        table("SHELTERS_TABLE"),
        table("INVENTORY_TABLE"),
        table("REQUESTS_TABLE"),
        table("CLAIMS_TABLE"),
        table("VOLUNTEER_LOCATIONS_TABLE"),
    )
