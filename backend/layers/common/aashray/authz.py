from pathlib import Path

from cedarpy import is_authorized

POLICIES = (Path(__file__).parent / "policies" / "aashray.cedar").read_text()


def uid(kind, identifier):
    return {"type": f"Aashray::{kind}", "id": identifier}


def allowed(user, action, kind, identifier, attrs=None):
    principal = uid("User", user["user_id"])
    resource = uid(kind, identifier)
    attributes = dict(attrs or {})
    if "volunteer_id" in attributes:
        attributes["volunteer"] = {"__entity": uid("User", attributes.pop("volunteer_id"))}
    entities = [{
        "uid": principal,
        "attrs": {"shelter_id": user["shelter_id"]} if user.get("shelter_id") else {},
        "parents": [uid("Role", user["role"].lower())],
    }]
    if resource != principal:
        entities.append({"uid": resource, "attrs": attributes, "parents": []})
    request = {"principal": principal, "action": uid("Action", action),
               "resource": resource, "context": {}}
    return is_authorized(request, POLICIES, entities).allowed
