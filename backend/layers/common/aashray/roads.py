"""Amazon Location Service route matrix helper with DynamoDB caching and Haversine fallback."""

import time
from decimal import Decimal
from functools import lru_cache

import boto3

from aashray import scoring

CACHE_TTL_SECONDS = 6 * 3600  # 6 hours


@lru_cache(maxsize=1)
def _routes_client():
    return boto3.client("geo-routes")


def _fallback_minutes(origins, destinations) -> dict[tuple[str, str], float]:
    out = {}
    for oid, olng, olat in origins:
        for did, dlng, dlat in destinations:
            km = scoring.haversine_km(float(olat), float(olng), float(dlat), float(dlng))
            out[(oid, did)] = scoring.estimate_minutes(km)
    return out


def minutes_between(origins, destinations, *, departure_time=None, routes_client=None):
    """Return ({(origin_id, dest_id): road_minutes}, estimated: bool).

    Each origin/destination is (id, lng, lat). Keep len(origins) * len(destinations) <= 100.
    Falls back to straight-line estimated travel times if the route service errors.
    """
    if not origins or not destinations:
        return {}, False

    client = routes_client or _routes_client()
    kwargs = {
        "Origins": [{"Position": [float(lng), float(lat)]} for _, lng, lat in origins],
        "Destinations": [{"Position": [float(lng), float(lat)]} for _, lng, lat in destinations],
        "TravelMode": "Car",
        "RoutingBoundary": {"Unbounded": True},
    }
    if departure_time is not None:
        kwargs["DepartureTime"] = (
            departure_time.isoformat() if hasattr(departure_time, "isoformat") else str(departure_time)
        )

    try:
        matrix = client.calculate_route_matrix(**kwargs)["RouteMatrix"]
        out = {}
        for o, row in zip(origins, matrix):
            for d, cell in zip(destinations, row):
                if not cell.get("Error") and cell.get("Duration") is not None:
                    out[(o[0], d[0])] = float(cell["Duration"]) / 60.0
        if out:
            return out, False
    except Exception:
        pass

    return _fallback_minutes(origins, destinations), True


def cached_point_to_shelter_minutes(points, shelters, travel_table=None, *, routes_client=None):
    """Return ({(point_id, shelter_id): road_minutes}, estimated: bool) using 6h TravelTimes cache."""
    if not points or not shelters:
        return {}, False

    now = int(time.time())
    minutes: dict[tuple[str, str], float] = {}
    estimated = False
    missing_points = set()
    missing_shelters = set()

    if travel_table is not None:
        for pt in points:
            for sh in shelters:
                pk = f"{pt['point_id']}#{sh['shelter_id']}"
                row = travel_table.get_item(Key={"pair_key": pk}).get("Item")
                if row and int(row.get("ttl", 0)) > now:
                    minutes[(pt["point_id"], sh["shelter_id"])] = float(row["minutes"])
                    if row.get("estimated"):
                        estimated = True
                else:
                    missing_points.add(pt["point_id"])
                    missing_shelters.add(sh["shelter_id"])
    else:
        missing_points = {p["point_id"] for p in points}
        missing_shelters = {s["shelter_id"] for s in shelters}

    if missing_points and missing_shelters:
        pts_to_query = [p for p in points if p["point_id"] in missing_points]
        shs_to_query = [s for s in shelters if s["shelter_id"] in missing_shelters]
        # Chunk origins so each matrix call stays well under 100 cells
        chunk_rows = max(1, 100 // max(1, len(shs_to_query)))
        dests = [(s["shelter_id"], float(s["lng"]), float(s["lat"])) for s in shs_to_query]
        for i in range(0, len(pts_to_query), chunk_rows):
            batch_pts = pts_to_query[i : i + chunk_rows]
            origins = [(p["point_id"], float(p["lng"]), float(p["lat"])) for p in batch_pts]
            fetched, batch_est = minutes_between(origins, dests, routes_client=routes_client)
            estimated = estimated or batch_est
            for pair, mins in fetched.items():
                minutes[pair] = mins
                if travel_table is not None:
                    travel_table.put_item(
                        Item={
                            "pair_key": f"{pair[0]}#{pair[1]}",
                            "minutes": Decimal(str(round(mins, 2))),
                            "estimated": batch_est,
                            "ttl": now + CACHE_TTL_SECONDS,
                        }
                    )

    return minutes, estimated

