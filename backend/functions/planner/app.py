"""Road routing, Tonight's Plan, On Your Way, and Fairness Boost endpoints (P10-P12)."""

from collections import defaultdict
from datetime import datetime, timezone

from boto3.dynamodb.conditions import Key

from aashray import planner, roads, scoring
from aashray.authz import allowed
from aashray.db import query_all, scan_all, table
from aashray.http import ApiError, dispatch, parse_body, query_param
from aashray.models import OnRouteBody

MAX_TRIPS = 20
DEFAULT_TRIPS = 10
NEAREST_POINTS = 5
NEAREST_SHELTERS = 8
MAX_ON_ROUTE = 8


def _parse_trips(raw) -> int:
    if raw is None or raw == "":
        return DEFAULT_TRIPS
    try:
        val = int(raw)
    except (TypeError, ValueError) as exc:
        raise ApiError(400, "VALIDATION_ERROR", "trips must be an integer between 1 and 20.") from exc
    if not (1 <= val <= MAX_TRIPS):
        raise ApiError(400, "VALIDATION_ERROR", "trips must be between 1 and 20.")
    return val


def _parse_depart_at(raw: str | None):
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise ApiError(400, "VALIDATION_ERROR", "depart_at must be an ISO 8601 timestamp.") from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=planner.IST)
    return dt.astimezone(timezone.utc)


def _enrich_requests(open_reqs, shelter_by_id):
    by_shelter = defaultdict(list)
    for req in open_reqs:
        by_shelter[req["shelter_id"]].append(req)

    enriched = []
    for req in open_reqs:
        sh = shelter_by_id.get(req["shelter_id"])
        if not sh or int(req.get("quantity_remaining", 0)) <= 0:
            continue
        temp = float(sh["tonight_min_c"]) if sh.get("tonight_min_c") is not None else None
        cold = scoring.coldness(temp)
        skipped = planner.compute_days_skipped(sh, by_shelter[sh["shelter_id"]])
        urg = planner.urgency(cold, skipped)
        enriched.append({
            **req,
            "shelter_name": sh["name"],
            "tonight_min_c": temp,
            "coldness": cold,
            "days_skipped": skipped,
            "urgency": urg,
        })
    return enriched


def _format_plan_item(bid, rid, bundle_by_id, req_by_id, point_by_id, minutes, estimated):
    b = bundle_by_id[bid]
    r = req_by_id[rid]
    pt = point_by_id[b["point_id"]]
    mins = max(1, round(float(minutes[(b["point_id"], r["shelter_id"])])))
    temp = r["tonight_min_c"]
    temp_str = "Forecast unavailable" if temp is None else f"{temp:g}°C tonight"
    parts = [temp_str, f"{mins} min road trip"]
    if r["days_skipped"] >= 1:
        noun = "day" if r["days_skipped"] == 1 else "days"
        parts.append(f"Not served for {r['days_skipped']} {noun}")
    return {
        "bundle_id": bid,
        "request_id": rid,
        "item_type": b["item_type"],
        "quantity": int(b["quantity"]),
        "point_id": b["point_id"],
        "point_name": pt["name"],
        "shelter_id": r["shelter_id"],
        "shelter_name": r["shelter_name"],
        "tonight_min_c": temp,
        "trip_minutes": mins,
        "days_skipped": r["days_skipped"],
        "estimated": estimated,
        "reason": ", ".join(parts),
    }


def _mid_lat_lng(point, shelter):
    return (float(point["lat"]) + float(shelter["lat"])) / 2.0, (float(point["lng"]) + float(shelter["lng"])) / 2.0


def handle(event, users, points, shelters, bundles, requests, claims, travel_times, *, routes_client=None):
    def get_plan(request, caller):
        if not allowed(caller, "viewPlan", "Plan", "tonight"):
            raise ApiError(403, "FORBIDDEN", "Volunteers and coordinators only.")
        trips = _parse_trips(query_param(request, "trips"))

        active_points = [p for p in scan_all(points) if p.get("active", True)]
        active_shelters = [s for s in scan_all(shelters) if s.get("active", True)]
        point_by_id = {p["point_id"]: p for p in active_points}
        shelter_by_id = {s["shelter_id"]: s for s in active_shelters}

        free_bundles = [
            b
            for b in query_all(
                bundles,
                IndexName="status-point-index",
                KeyConditionExpression=Key("status").eq("AVAILABLE"),
            )
            if not b.get("is_demo") and b["point_id"] in point_by_id
        ]
        open_reqs = [
            r
            for r in query_all(
                requests,
                IndexName="status-created-index",
                KeyConditionExpression=Key("status").eq("OPEN"),
            )
            if not r.get("is_demo") and int(r.get("quantity_remaining", 0)) > 0
        ]
        enriched_reqs = _enrich_requests(open_reqs, shelter_by_id)
        bundle_by_id = {b["bundle_id"]: b for b in free_bundles}
        req_by_id = {r["request_id"]: r for r in enriched_reqs}

        minutes, estimated = roads.cached_point_to_shelter_minutes(
            active_points, active_shelters, travel_times, routes_client=routes_client
        )

        planned_pairs = planner.plan_tonight(free_bundles, enriched_reqs, minutes, max_trips=trips)
        plan_items = [
            _format_plan_item(bid, rid, bundle_by_id, req_by_id, point_by_id, minutes, estimated)
            for bid, rid in planned_pairs
        ]
        planned_metrics = planner.summarize_metrics(planned_pairs, bundle_by_id, req_by_id, minutes)
        gaps = planner.compute_gaps(enriched_reqs, planned_pairs, free_bundles, bundle_by_id)

        out = {
            "simulation_label": "Simulation on current stock and requests",
            "trips_requested": trips,
            "estimated": estimated,
            "plan": plan_items,
            "metrics": planned_metrics,
            "gaps": gaps,
        }

        if caller["role"] == "COORDINATOR":
            baseline_pairs = planner.first_come(free_bundles, enriched_reqs, minutes, max_trips=trips)
            baseline_metrics = planner.summarize_metrics(baseline_pairs, bundle_by_id, req_by_id, minutes)
            out["baseline"] = [
                _format_plan_item(bid, rid, bundle_by_id, req_by_id, point_by_id, minutes, estimated)
                for bid, rid in baseline_pairs
            ]
            out["baseline_metrics"] = baseline_metrics
            diff = planned_metrics["cold_units"] - baseline_metrics["cold_units"]
            out["summary"] = (
                f"Tonight's Plan schedules {planned_metrics['trips']} trips ({planned_metrics['total_units']} units, "
                f"{planned_metrics['cold_units']} to cold shelters in {planned_metrics['total_minutes']} min), "
                f"compared with {baseline_metrics['cold_units']} cold-shelter units under first-come-first-served "
                f"({diff:+d} units)."
            )
        else:
            out["summary"] = (
                f"{planned_metrics['trips']} suggested trips covering {planned_metrics['total_units']} units. "
                "Stock is reserved only when you claim a delivery."
            )
            # Compute optimal stop order if the volunteer has 1-2 active claims
            vol_claims = [
                c
                for c in query_all(
                    claims,
                    IndexName="volunteer-created-index",
                    KeyConditionExpression=Key("volunteer_id").eq(caller["user_id"]),
                )
                if not c.get("is_demo") and c["status"] in ("CLAIMED", "PICKED_UP")
            ]
            if 1 <= len(vol_claims) <= 2:
                mapped = [
                    {
                        "claim_id": c["claim_id"],
                        "status": c["status"],
                        "pickup": c["point_id"],
                        "drop": c["shelter_id"],
                    }
                    for c in vol_claims
                    if c["point_id"] in point_by_id and c["shelter_id"] in shelter_by_id
                ]
                if mapped:
                    # Build symmetric pair times among active stops starting at the first pickup
                    place_coords = {
                        **{pid: (float(p["lng"]), float(p["lat"])) for pid, p in point_by_id.items()},
                        **{sid: (float(s["lng"]), float(s["lat"])) for sid, s in shelter_by_id.items()},
                    }
                    stop_ids = list({mapped[0]["pickup"]} | {x for m in mapped for x in (m["pickup"], m["drop"])})
                    t_stops = {}
                    for a in stop_ids:
                        for b in stop_ids:
                            if a == b:
                                t_stops[a, b] = 0.0
                            elif (a, b) in minutes:
                                t_stops[a, b] = minutes[a, b]
                            elif (b, a) in minutes:
                                t_stops[a, b] = minutes[b, a]
                            else:
                                lng1, lat1 = place_coords[a]
                                lng2, lat2 = place_coords[b]
                                t_stops[a, b] = scoring.estimate_minutes(scoring.haversine_km(lat1, lng1, lat2, lng2))
                    try:
                        order = planner.best_stop_order(mapped[0]["pickup"], mapped, t_stops)
                        out["active_stop_order"] = [
                            {
                                "kind": kind,
                                "claim_id": cid,
                                "place_id": place_id,
                                "place_name": (
                                    point_by_id[place_id]["name"]
                                    if kind == "pickup"
                                    else shelter_by_id[place_id]["name"]
                                ),
                            }
                            for kind, cid, place_id in order
                        ]
                    except ValueError:
                        pass

        return out

    def on_route(request, caller):
        if not allowed(caller, "planOnRoute", "Plan", "on-route"):
            raise ApiError(403, "FORBIDDEN", "Volunteers and coordinators only.")
        body = parse_body(request, OnRouteBody)
        depart_dt = _parse_depart_at(body.depart_at)

        active_points = [p for p in scan_all(points) if p.get("active", True)]
        active_shelters = [s for s in scan_all(shelters) if s.get("active", True)]
        point_by_id = {p["point_id"]: p for p in active_points}
        shelter_by_id = {s["shelter_id"]: s for s in active_shelters}

        free_bundles = [
            b
            for b in query_all(
                bundles,
                IndexName="status-point-index",
                KeyConditionExpression=Key("status").eq("AVAILABLE"),
            )
            if not b.get("is_demo") and b["point_id"] in point_by_id
        ]
        open_reqs = [
            r
            for r in query_all(
                requests,
                IndexName="status-created-index",
                KeyConditionExpression=Key("status").eq("OPEN"),
            )
            if not r.get("is_demo") and int(r.get("quantity_remaining", 0)) > 0
        ]
        enriched_reqs = _enrich_requests(open_reqs, shelter_by_id)
        if not free_bundles or not enriched_reqs:
            return {"items": [], "estimated": False}

        points_with_stock = [point_by_id[pid] for pid in {b["point_id"] for b in free_bundles}]
        shelters_with_need = [shelter_by_id[sid] for sid in {r["shelter_id"] for r in enriched_reqs}]

        mid_lat = (body.start.lat + body.end.lat) / 2.0
        mid_lng = (body.start.lng + body.end.lng) / 2.0
        near_points = sorted(
            points_with_stock,
            key=lambda p: scoring.haversine_km(mid_lat, mid_lng, float(p["lat"]), float(p["lng"])),
        )[:NEAREST_POINTS]
        near_shelters = sorted(
            shelters_with_need,
            key=lambda s: scoring.haversine_km(mid_lat, mid_lng, float(s["lat"]), float(s["lng"])),
        )[:NEAREST_SHELTERS]

        start_node = [("start", body.start.lng, body.start.lat)]
        end_node = [("end", body.end.lng, body.end.lat)]
        pt_nodes = [(p["point_id"], float(p["lng"]), float(p["lat"])) for p in near_points]
        sh_nodes = [(s["shelter_id"], float(s["lng"]), float(s["lat"])) for s in near_shelters]

        t1, e1 = roads.minutes_between(
            start_node, pt_nodes + end_node, departure_time=depart_dt, routes_client=routes_client
        )
        if depart_dt is not None:
            t2, e2 = roads.minutes_between(
                pt_nodes, sh_nodes, departure_time=depart_dt, routes_client=routes_client
            )
        else:
            t2, e2 = roads.cached_point_to_shelter_minutes(
                near_points, near_shelters, travel_times, routes_client=routes_client
            )
        t3, e3 = roads.minutes_between(
            sh_nodes, end_node, departure_time=depart_dt, routes_client=routes_client
        )

        estimated = e1 or e2 or e3
        t_all = {**t1, **t2, **t3}

        near_pt_ids = {p["point_id"] for p in near_points}
        near_sh_ids = {s["shelter_id"] for s in near_shelters}
        cand_bundles = [b for b in free_bundles if b["point_id"] in near_pt_ids]
        cand_reqs = [r for r in enriched_reqs if r["shelter_id"] in near_sh_ids]

        matches = planner.on_your_way(
            cand_bundles, cand_reqs, t_all, max_extra=float(body.max_extra_minutes)
        )[:MAX_ON_ROUTE]
        direct_minutes = max(0, round(float(t_all.get(("start", "end"), 0))))
        bundle_by_id = {b["bundle_id"]: b for b in cand_bundles}
        req_by_id = {r["request_id"]: r for r in cand_reqs}

        items = []
        for m in matches:
            b = bundle_by_id[m["bundle_id"]]
            r = req_by_id[m["request_id"]]
            pt = point_by_id[b["point_id"]]
            temp = r["tonight_min_c"]
            temp_str = "Forecast unavailable" if temp is None else f"{temp:g}°C tonight"
            reason = f"+{m['extra_minutes']} min detour, {temp_str}"
            if r["days_skipped"] >= 1:
                noun = "day" if r["days_skipped"] == 1 else "days"
                reason += f", Not served for {r['days_skipped']} {noun}"
            items.append({
                "bundle_id": m["bundle_id"],
                "request_id": m["request_id"],
                "item_type": b["item_type"],
                "quantity": int(b["quantity"]),
                "point_id": b["point_id"],
                "point_name": pt["name"],
                "shelter_id": r["shelter_id"],
                "shelter_name": r["shelter_name"],
                "tonight_min_c": temp,
                "extra_minutes": m["extra_minutes"],
                "direct_minutes": m["direct_minutes"],
                "detour_minutes": m["detour_minutes"],
                "pickup_minutes": m["pickup_minutes"],
                "delivery_minutes": m["delivery_minutes"],
                "finish_minutes": m["finish_minutes"],
                "score": m["score"],
                "estimated": estimated,
                "stops": [
                    f"Pick up at {pt['name']} (~{m['pickup_minutes']} min from start)",
                    f"Deliver to {r['shelter_name']} (~{m['delivery_minutes']} min)",
                    f"Continue to destination (~{m['finish_minutes']} min)",
                ],
                "reason": reason,
            })

        return {"items": items, "estimated": estimated, "direct_minutes": direct_minutes}

    return dispatch(
        event,
        users,
        {
            "GET /plan": get_plan,
            "POST /plan/on-route": on_route,
        },
    )


def handler(event, context):
    return handle(
        event,
        table("USERS_TABLE"),
        table("COLLECTION_POINTS_TABLE"),
        table("SHELTERS_TABLE"),
        table("BUNDLES_TABLE"),
        table("REQUESTS_TABLE"),
        table("CLAIMS_TABLE"),
        table("TRAVEL_TIMES_TABLE"),
    )

