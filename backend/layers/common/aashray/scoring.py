"""Cold-priority scoring (project document F5). Pure functions: no AWS calls, easy to test.

    urgency = max(0.1, clamp((18 - tonight_min_c) / 12, 0, 1))
    score   = units * urgency / max(trip_minutes, 10)

Trip minutes are estimated from straight-line distance until Phase 10 adds road times from
Amazon Location, so every match is labelled "estimated".
"""

from math import asin, cos, radians, sin, sqrt

EARTH_RADIUS_KM = 6371.0088
ROAD_FACTOR = 1.3          # roads are longer than the straight line
CITY_SPEED_KMH = 25.0      # average speed for an evening city trip
MIN_TRIP_MINUTES = 10      # stops very short trips from dominating the score
NEUTRAL_COLDNESS = 0.5     # used when no forecast has been fetched yet
URGENCY_FLOOR = 0.1        # keeps warm nights from scoring everything zero
MAX_MATCHES = 20

ITEM_NOUN = {"BLANKET": "blankets", "JACKET_ADULT": "adult jackets",
             "JACKET_CHILD": "child jackets", "SWEATER": "sweaters"}


def haversine_km(lat1, lng1, lat2, lng2):
    d_lat, d_lng = radians(lat2 - lat1), radians(lng2 - lng1)
    a = sin(d_lat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(d_lng / 2) ** 2
    return 2 * EARTH_RADIUS_KM * asin(sqrt(a))


def estimate_minutes(km):
    return km * ROAD_FACTOR / CITY_SPEED_KMH * 60


def coldness(tonight_min_c):
    """0 at 18 C or warmer, 1 at 6 C or colder, neutral when there is no forecast."""
    if tonight_min_c is None:
        return NEUTRAL_COLDNESS
    return min(1.0, max(0.0, (18.0 - float(tonight_min_c)) / 12.0))


def urgency(tonight_min_c=None):
    return max(URGENCY_FLOOR, coldness(tonight_min_c))


def score(units, urgency_value, trip_minutes):
    return units * urgency_value / max(trip_minutes, MIN_TRIP_MINUTES)


def _temp_text(tonight_min_c):
    return "no forecast yet" if tonight_min_c is None else f"{float(tonight_min_c):g}°C tonight"


def reason_for(item_type, short, tonight_min_c, minutes):
    return f"{_temp_text(tonight_min_c)}, {short} {ITEM_NOUN.get(item_type, 'items')} short, {minutes} min"


def rank_matches(bundles, requests, shelters, points, origin=None, limit=MAX_MATCHES):
    """Rank every eligible (bundle, request) pair, best first.

    A pair is eligible when the item types match and the bundle fits what the request still needs.
    `origin` is the volunteer's (lat, lng) or None. With an origin the trip is
    volunteer -> pickup -> shelter; without one it is pickup -> shelter.
    """
    shelter_by_id = {s["shelter_id"]: s for s in shelters}
    point_by_id = {p["point_id"]: p for p in points}
    found = []
    for request in requests:
        short = int(request["quantity_remaining"])
        shelter = shelter_by_id.get(request["shelter_id"])
        if short <= 0 or not shelter:
            continue
        temp = shelter.get("tonight_min_c")
        temp = None if temp is None else float(temp)
        for bundle in bundles:
            point = point_by_id.get(bundle["point_id"])
            units = int(bundle["quantity"])
            if not point or bundle["item_type"] != request["item_type"] or units > short:
                continue
            leg = haversine_km(float(point["lat"]), float(point["lng"]),
                               float(shelter["lat"]), float(shelter["lng"]))
            if origin:
                leg += haversine_km(origin[0], origin[1], float(point["lat"]), float(point["lng"]))
            minutes = estimate_minutes(leg)
            value = score(units, urgency(temp), minutes)
            found.append({
                "bundle_id": bundle["bundle_id"], "request_id": request["request_id"],
                "item_type": bundle["item_type"], "quantity": units,
                "point_id": point["point_id"], "point_name": point["name"],
                "point_lat": float(point["lat"]), "point_lng": float(point["lng"]),
                "shelter_id": shelter["shelter_id"], "shelter_name": shelter["name"],
                "shelter_lat": float(shelter["lat"]), "shelter_lng": float(shelter["lng"]),
                "quantity_short": short, "tonight_min_c": temp,
                "score": round(value, 2), "distance_km": round(leg, 1),
                "trip_minutes": max(1, round(minutes)), "estimated": True,
                "reason": reason_for(bundle["item_type"], short, temp, max(1, round(minutes))),
                "_sort": (value, -minutes, bundle["bundle_id"], request["request_id"]),
            })
    found.sort(key=lambda m: m["_sort"], reverse=True)
    for match in found:
        del match["_sort"]
    return found[:limit]
