from aashray.authz import allowed
from aashray.db import new_id, scan_all, table, to_decimal
from aashray.http import ApiError, dispatch, parse_body
from aashray.models import CreatePlaceBody


def handle(event, users, shelters):
    def list_shelters(_request, _caller):
        items = [s for s in scan_all(shelters) if s.get("active", True)]
        items.sort(key=lambda s: s.get("name", "").lower())
        return {"items": items}

    def create_shelter(request, caller):
        if not allowed(caller, "createShelter", "Shelter", "new"):
            raise ApiError(403, "FORBIDDEN", "Coordinator access required.")
        body = parse_body(request, CreatePlaceBody)
        item = {
            "shelter_id": new_id("sh"),
            "name": body.name,
            "address": body.address,
            "city": body.city,
            "lat": to_decimal(body.lat),
            "lng": to_decimal(body.lng),
            "active": True,
        }
        shelters.put_item(Item=item)
        return 201, item

    return dispatch(event, users, {
        "GET /shelters": list_shelters,
        "POST /shelters": create_shelter,
    })


def handler(event, context):
    return handle(event, table("USERS_TABLE"), table("SHELTERS_TABLE"))
