from aashray.authz import allowed
from aashray.db import table
from aashray.http import ApiError, dispatch, parse_body
from aashray.models import ParseRequestBody
from aashray.parsing import parse_text


def handle(event, users):
    def parse_request(request, caller):
        body = parse_body(request, ParseRequestBody)
        # Same rule as creating a request: a shelter for itself, or a coordinator. Nothing is saved here.
        if not allowed(caller, "createRequest", "Request", "new", {"shelter_id": caller.get("shelter_id") or "none"}):
            raise ApiError(403, "FORBIDDEN", "Only shelters and coordinators can draft requests.")
        if caller["role"] == "SHELTER" and not caller.get("shelter_id"):
            raise ApiError(403, "FORBIDDEN", "Shelter account is not linked to a shelter.")
        return parse_text(body.text)

    return dispatch(event, users, {"POST /requests/parse": parse_request})


def handler(event, context):
    return handle(event, table("USERS_TABLE"))
