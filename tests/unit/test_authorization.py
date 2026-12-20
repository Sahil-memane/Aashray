import json
import sys
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend/layers/common"))
from aashray.authz import allowed
from aashray.http import dispatch


@pytest.mark.parametrize("role,action,attrs,expected", [
    ("COORDINATOR", "updateRole", {}, True),
    ("VOLUNTEER", "updateRole", {}, False),
    ("SHELTER", "updateRole", {}, False),
    ("VOLUNTEER", "claimBundle", {}, True),
    ("VOLUNTEER", "listMatches", {}, True),
    ("SHELTER", "listMatches", {}, False),
    ("COORDINATOR", "listMatches", {}, True),
    ("VOLUNTEER", "deliverClaim", {"volunteer_id": "alice"}, True),
    ("VOLUNTEER", "deliverClaim", {"volunteer_id": "bob"}, False),
    ("SHELTER", "createRequest", {"shelter_id": "north"}, True),
    ("SHELTER", "updateRequest", {"shelter_id": "south"}, False),
    ("VOLUNTEER", "createRequest", {"shelter_id": "north"}, False),
])
def test_role_boundaries(role, action, attrs, expected):
    user = {"user_id": "alice", "role": role, "shelter_id": "north"}
    assert allowed(user, action, "Resource", "r1", attrs) == expected


def test_me_uses_database_role_and_requires_access_token():
    users = Mock()
    users.get_item.return_value = {"Item": {"role": "VOLUNTEER", "version": Decimal("2")}}
    routes = {"GET /me": lambda request, user: user}
    event = {"routeKey": "GET /me"}
    assert dispatch(event, users, routes)["statusCode"] == 401
    claims = {"sub": "alice", "token_use": "id", "cognito:groups": "coordinator"}
    event["requestContext"] = {"authorizer": {"jwt": {"claims": claims}}}
    assert dispatch(event, users, routes)["statusCode"] == 401
    claims["token_use"] = "access"
    assert json.loads(dispatch(event, users, routes)["body"]) == {"role": "VOLUNTEER", "version": 2}
    users.get_item.assert_called_once_with(Key={"user_id": "alice"}, ConsistentRead=True)
