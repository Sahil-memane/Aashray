from boto3.dynamodb.conditions import Key

from aashray.authz import allowed
from aashray.db import query_all, scan_all, table
from aashray.http import ApiError, dispatch, query_param
from aashray.scoring import rank_matches


def parse_origin(request):
    raw_lat, raw_lng = query_param(request, "lat"), query_param(request, "lng")
    if raw_lat is None and raw_lng is None:
        return None
    try:
        lat, lng = float(raw_lat), float(raw_lng)
    except (TypeError, ValueError):
        raise ApiError(400, "VALIDATION_ERROR", "Send both lat and lng as numbers, or neither.") from None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):  # also rejects NaN
        raise ApiError(400, "VALIDATION_ERROR", "lat must be -90 to 90 and lng -180 to 180.")
    return lat, lng


def handle(event, users, shelters, points, bundles, requests):
    def list_matches(request, caller):
        if not allowed(caller, "listMatches", "Match", "list"):
            raise ApiError(403, "FORBIDDEN", "Only volunteers can see matches.")
        origin = parse_origin(request)
        free = [b for b in query_all(bundles, IndexName="status-point-index",
                                     KeyConditionExpression=Key("status").eq("AVAILABLE"))
                if not b.get("is_demo")]
        needs = [r for r in query_all(requests, IndexName="status-created-index",
                                      KeyConditionExpression=Key("status").eq("OPEN"))
                 if not r.get("is_demo") and int(r["quantity_remaining"]) > 0]
        items = rank_matches(free, needs, [s for s in scan_all(shelters) if s.get("active", True)],
                             [p for p in scan_all(points) if p.get("active", True)], origin)
        return {"items": items, "located": origin is not None}

    return dispatch(event, users, {"GET /matches": list_matches})


def handler(event, context):
    return handle(event, table("USERS_TABLE"), table("SHELTERS_TABLE"),
                  table("COLLECTION_POINTS_TABLE"), table("BUNDLES_TABLE"), table("REQUESTS_TABLE"))
