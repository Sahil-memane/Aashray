import importlib.util
import json
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/layers/common"))


def load_module(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


map_app = load_module("map_app", "backend/functions/map/app.py")


def make_event(route_key: str, sub: str, body=None, path_params=None):
    ev = {
        "routeKey": route_key,
        "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}},
    }
    if body is not None:
        ev["body"] = json.dumps(body)
    if path_params is not None:
        ev["pathParameters"] = path_params
    return ev


def _setup_tables(role: str, shelter_id: str | None = None):
    now = datetime.now(timezone.utc)
    users = Mock()
    user_item = {"user_id": "u1", "role": role}
    if shelter_id:
        user_item["shelter_id"] = shelter_id
    users.get_item.return_value = {"Item": user_item}

    points = Mock()
    points.scan.return_value = {
        "Items": [
            {"point_id": "pt_01", "name": "Hub 1", "address": "A", "city": "Pune", "lat": Decimal("18.51"), "lng": Decimal("73.81"), "active": True}
        ]
    }
    shelters = Mock()
    shelters.scan.return_value = {
        "Items": [
            {"shelter_id": "sh_01", "name": "Cold Short", "address": "S1", "city": "Pune", "lat": Decimal("18.53"), "lng": Decimal("73.85"), "tonight_min_c": Decimal("8"), "active": True},
            {"shelter_id": "sh_02", "name": "Warm Short", "address": "S2", "city": "Pune", "lat": Decimal("18.55"), "lng": Decimal("73.88"), "tonight_min_c": Decimal("17"), "active": True},
            {"shelter_id": "sh_03", "name": "Covered", "address": "S3", "city": "Pune", "lat": Decimal("18.50"), "lng": Decimal("73.92"), "tonight_min_c": Decimal("9"), "active": True},
        ]
    }
    inventory_tbl = Mock()
    inventory_tbl.scan.return_value = {
        "Items": [{"point_id": "pt_01", "item_type": "BLANKET", "available": Decimal("25")}]
    }
    requests = Mock()
    requests.query.return_value = {
        "Items": [
            {"request_id": "r1", "shelter_id": "sh_01", "item_type": "BLANKET", "quantity_remaining": Decimal("20"), "status": "OPEN", "is_demo": False},
            {"request_id": "r2", "shelter_id": "sh_02", "item_type": "JACKET_ADULT", "quantity_remaining": Decimal("10"), "status": "OPEN", "is_demo": False},
            {"request_id": "r3", "shelter_id": "sh_03", "item_type": "BLANKET", "quantity_remaining": Decimal("0"), "status": "OPEN", "is_demo": False},
        ]
    }
    claims = Mock()
    claims_map = {
        "c_sh01": {"claim_id": "c_sh01", "shelter_id": "sh_01", "point_id": "pt_01", "item_type": "BLANKET", "quantity": Decimal("10"), "status": "PICKED_UP", "volunteer_id": "v1", "is_demo": False},
        "c_sh02": {"claim_id": "c_sh02", "shelter_id": "sh_02", "point_id": "pt_01", "item_type": "JACKET_ADULT", "quantity": Decimal("5"), "status": "CLAIMED", "volunteer_id": "v2", "is_demo": False},
        "c_stale": {"claim_id": "c_stale", "shelter_id": "sh_01", "point_id": "pt_01", "item_type": "BLANKET", "quantity": Decimal("5"), "status": "PICKED_UP", "volunteer_id": "v3", "is_demo": False},
        "c_done": {"claim_id": "c_done", "shelter_id": "sh_01", "point_id": "pt_01", "item_type": "BLANKET", "quantity": Decimal("5"), "status": "DELIVERED", "volunteer_id": "v4", "is_demo": False},
    }
    claims.get_item.side_effect = lambda Key, ConsistentRead=False: (
        {"Item": claims_map[Key["claim_id"]]} if Key["claim_id"] in claims_map else {}
    )
    locations = Mock()
    locations.scan.return_value = {
        "Items": [
            {"claim_id": "c_sh01", "lat": Decimal("18.52"), "lng": Decimal("73.83"), "updated_at": (now - timedelta(seconds=20)).isoformat()},
            {"claim_id": "c_sh02", "lat": Decimal("18.54"), "lng": Decimal("73.86"), "updated_at": (now - timedelta(seconds=30)).isoformat()},
            {"claim_id": "c_stale", "lat": Decimal("18.52"), "lng": Decimal("73.83"), "updated_at": (now - timedelta(minutes=3)).isoformat()},
            {"claim_id": "c_done", "lat": Decimal("18.52"), "lng": Decimal("73.83"), "updated_at": (now - timedelta(seconds=10)).isoformat()},
        ]
    }
    return users, points, shelters, inventory_tbl, requests, claims, locations


def test_map_colors_and_role_filtered_volunteers():
    # Coordinator sees both active recent volunteers, ignores stale (>2 min) and DELIVERED
    resp = map_app.handle(make_event("GET /map", "u1"), *_setup_tables("COORDINATOR"))
    assert resp["statusCode"] == 200
    body = json.loads(resp["body"])
    colors = {s["shelter_id"]: s["urgency_color"] for s in body["shelters"]}
    assert colors == {"sh_01": "red", "sh_02": "amber", "sh_03": "green"}
    assert body["points"][0]["available_units"] == 25
    assert {v["claim_id"] for v in body["volunteers"]} == {"c_sh01", "c_sh02"}

    # Shelter caretaker sees only volunteers heading to their own shelter
    sh_resp = json.loads(map_app.handle(make_event("GET /map", "u1"), *_setup_tables("SHELTER", "sh_01"))["body"])
    assert [v["claim_id"] for v in sh_resp["volunteers"]] == ["c_sh01"]

    # Volunteers never see other volunteers
    vol_resp = json.loads(map_app.handle(make_event("GET /map", "u1"), *_setup_tables("VOLUNTEER"))["body"])
    assert vol_resp["volunteers"] == []


def test_share_location_ownership_state_and_rate_limit():
    users, points, shelters, inv, reqs, claims, locations = _setup_tables("VOLUNTEER")
    locations.get_item.return_value = {}

    # Another volunteer's claim -> 403
    ev_other = make_event("POST /claims/{id}/location", "u1", {"lat": 18.52, "lng": 73.85}, {"id": "c_sh01"})
    assert map_app.handle(ev_other, users, points, shelters, inv, reqs, claims, locations)["statusCode"] == 403

    # Delivered claim -> 409
    users.get_item.return_value = {"Item": {"user_id": "v4", "role": "VOLUNTEER"}}
    ev_done = make_event("POST /claims/{id}/location", "v4", {"lat": 18.52, "lng": 73.85}, {"id": "c_done"})
    assert map_app.handle(ev_done, users, points, shelters, inv, reqs, claims, locations)["statusCode"] == 409

    # Own active claim -> 204
    users.get_item.return_value = {"Item": {"user_id": "v1", "role": "VOLUNTEER"}}
    ev_ok = make_event("POST /claims/{id}/location", "v1", {"lat": 18.52, "lng": 73.85}, {"id": "c_sh01"})
    resp_ok = map_app.handle(ev_ok, users, points, shelters, inv, reqs, claims, locations)
    assert resp_ok["statusCode"] == 204
    assert resp_ok["body"] == ""
    locations.put_item.assert_called_once()

    # Rapid second update within 15s -> 429 RATE_LIMITED
    locations.get_item.return_value = {
        "Item": {"claim_id": "c_sh01", "updated_at": datetime.now(timezone.utc).isoformat()}
    }
    resp_rl = map_app.handle(ev_ok, users, points, shelters, inv, reqs, claims, locations)
    assert resp_rl["statusCode"] == 429
