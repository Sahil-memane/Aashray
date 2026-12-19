import json
import sys
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/layers/common"))

import importlib.util


def load_module(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


shelters_app = load_module("shelters_app", "backend/functions/shelters/app.py")
stock_app = load_module("stock_app", "backend/functions/stock/app.py")
requests_app = load_module("requests_app", "backend/functions/requests/app.py")


def make_event(route_key: str, sub: str, body=None, path_params=None, query=None):
    ev = {
        "routeKey": route_key,
        "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}},
    }
    if body is not None:
        ev["body"] = json.dumps(body)
    if path_params is not None:
        ev["pathParameters"] = path_params
    if query is not None:
        ev["queryStringParameters"] = query
    return ev


def mock_users(user_item):
    tbl = Mock()
    tbl.get_item.return_value = {"Item": user_item}
    return tbl


def test_create_shelter_coordinator_only():
    vol = mock_users({"user_id": "v1", "role": "VOLUNTEER"})
    shelters = Mock()
    ev = make_event(
        "POST /shelters",
        "v1",
        {"name": "Camp A", "address": "MG Road", "city": "Pune", "lat": 18.52, "lng": 73.85},
    )
    resp = shelters_app.handle(ev, vol, shelters)
    assert resp["statusCode"] == 403

    coord = mock_users({"user_id": "c1", "role": "COORDINATOR"})
    resp_ok = shelters_app.handle(ev, coord, shelters)
    assert resp_ok["statusCode"] == 201
    created = json.loads(resp_ok["body"])
    assert created["shelter_id"].startswith("sh_")
    assert created["lat"] == 18.52
    shelters.put_item.assert_called_once()


def test_create_bundle_validates_point_and_excludes_demo():
    coord = mock_users({"user_id": "c1", "role": "COORDINATOR"})
    points = Mock()
    bundles = Mock()

    points.get_item.return_value = {}
    ev = make_event(
        "POST /bundles", "c1", {"point_id": "pt_missing", "item_type": "BLANKET", "quantity": 10}
    )
    assert stock_app.handle(ev, coord, points, bundles)["statusCode"] == 404

    points.get_item.return_value = {"Item": {"point_id": "pt_01"}}
    ev_ok = make_event(
        "POST /bundles", "c1", {"point_id": "pt_01", "item_type": "BLANKET", "quantity": 10}
    )
    resp = stock_app.handle(ev_ok, coord, points, bundles)
    assert resp["statusCode"] == 201
    body = json.loads(resp["body"])
    assert body["status"] == "AVAILABLE"
    assert body["version"] == 1

    bundles.query.return_value = {
        "Items": [
            {"bundle_id": "b_real", "is_demo": False, "created_at": "2026-12-20T01:00:00Z"},
            {"bundle_id": "b_demo", "is_demo": True, "created_at": "2026-12-20T01:01:00Z"},
        ]
    }
    list_resp = stock_app.handle(make_event("GET /bundles", "c1"), coord, points, bundles)
    assert list_resp["statusCode"] == 200
    assert [b["bundle_id"] for b in json.loads(list_resp["body"])["items"]] == ["b_real"]


def test_requests_shelter_isolation_and_version_conflict():
    caretaker = mock_users({"user_id": "s1", "role": "SHELTER", "shelter_id": "sh_01"})
    shelters = Mock()
    shelters.get_item.return_value = {"Item": {"shelter_id": "sh_01"}}
    reqs = Mock()

    # Caretaker cannot create request for another shelter
    bad_create = make_event(
        "POST /requests",
        "s1",
        {"shelter_id": "sh_02", "item_type": "BLANKET", "quantity_needed": 15},
    )
    assert requests_app.handle(bad_create, caretaker, shelters, reqs)["statusCode"] == 403

    # Caretaker creates request for own shelter
    good_create = make_event(
        "POST /requests",
        "s1",
        {"shelter_id": "sh_01", "item_type": "BLANKET", "quantity_needed": 25},
    )
    resp = requests_app.handle(good_create, caretaker, shelters, reqs)
    assert resp["statusCode"] == 201
    created = json.loads(resp["body"])
    assert created["quantity_remaining"] == 25
    assert created["quantity_committed"] == 0
    assert created["status"] == "OPEN"

    # Caretaker cannot edit another shelter's request
    reqs.get_item.return_value = {
        "Item": {
            "request_id": "r_other",
            "shelter_id": "sh_02",
            "quantity_committed": Decimal("0"),
            "quantity_delivered": Decimal("0"),
            "version": Decimal("1"),
        }
    }
    other_patch = make_event(
        "PATCH /requests/{id}",
        "s1",
        {"quantity_needed": 5, "version": 1},
        path_params={"id": "r_other"},
    )
    assert requests_app.handle(other_patch, caretaker, shelters, reqs)["statusCode"] == 403

    # Lowering need below committed triggers reroute flag
    reqs.get_item.return_value = {
        "Item": {
            "request_id": "r_01",
            "shelter_id": "sh_01",
            "quantity_committed": Decimal("10"),
            "quantity_delivered": Decimal("0"),
            "version": Decimal("2"),
        }
    }
    reqs.update_item.return_value = {
        "Attributes": {
            "request_id": "r_01",
            "shelter_id": "sh_01",
            "quantity_needed": Decimal("5"),
            "quantity_committed": Decimal("10"),
            "quantity_delivered": Decimal("0"),
            "quantity_remaining": Decimal("-5"),
            "status": "OPEN",
            "version": Decimal("3"),
        }
    }
    patch_ok = make_event(
        "PATCH /requests/{id}",
        "s1",
        {"quantity_needed": 5, "version": 2},
        path_params={"id": "r_01"},
    )
    patch_resp = requests_app.handle(patch_ok, caretaker, shelters, reqs)
    assert patch_resp["statusCode"] == 200
    patch_body = json.loads(patch_resp["body"])
    assert patch_body["reroute_triggered"] is True
    assert patch_body["quantity_remaining"] == -5

    # Stale version returns 409 VERSION_CONFLICT
    reqs.update_item.side_effect = ClientError(
        {"Error": {"Code": "ConditionalCheckFailedException", "Message": "stale"}}, "UpdateItem"
    )
    conflict_resp = requests_app.handle(patch_ok, caretaker, shelters, reqs)
    assert conflict_resp["statusCode"] == 409
    assert json.loads(conflict_resp["body"])["error"]["code"] == "VERSION_CONFLICT"
