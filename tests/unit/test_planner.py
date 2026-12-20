import importlib.util
import json
import sys
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/layers/common"))

from aashray import planner, roads


def load_module(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


planner_app = load_module("planner_app", "backend/functions/planner/app.py")


def make_event(route_key: str, sub: str, body=None, query=None):
    ev = {
        "routeKey": route_key,
        "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}},
    }
    if body is not None:
        ev["body"] = json.dumps(body)
    if query is not None:
        ev["queryStringParameters"] = query
    return ev


def test_fairness_urgency_and_days_skipped():
    assert planner.urgency(0.0, 0) == pytest.approx(0.1)
    assert planner.urgency(0.5, 0) == pytest.approx(0.5)
    assert planner.urgency(0.5, 2) == pytest.approx(0.7)
    assert planner.urgency(0.5, 5) == pytest.approx(0.8)  # capped at 3 days (+60%)

    sh_old = {"shelter_id": "sh_1", "last_served_date": "2026-12-17"}
    sh_new = {"shelter_id": "sh_2", "last_served_date": "2026-12-19"}
    today = date(2026, 12, 20)
    assert planner.compute_days_skipped(sh_old, [], today) == 3
    assert planner.compute_days_skipped(sh_new, [], today) == 1
    assert planner.compute_days_skipped(
        {}, [{"created_at": "2026-12-18T10:00:00+00:00"}], today
    ) == 2


def test_plan_tonight_beats_first_come_and_computes_gaps():
    bundles = [
        {"bundle_id": "b1", "point_id": "pt1", "item_type": "BLANKET", "quantity": 10, "created_at": "2026-12-20T01:00:00Z"},
    ]
    reqs = [
        {
            "request_id": "r_warm", "shelter_id": "sh_warm", "shelter_name": "Warm",
            "item_type": "BLANKET", "quantity_remaining": 10, "tonight_min_c": 16.0,
            "coldness": 0.17, "urgency": 0.17, "created_at": "2026-12-20T01:00:00Z",
        },
        {
            "request_id": "r_cold", "shelter_id": "sh_cold", "shelter_name": "Cold",
            "item_type": "BLANKET", "quantity_remaining": 10, "tonight_min_c": 8.0,
            "coldness": 0.83, "urgency": 0.83, "created_at": "2026-12-20T02:00:00Z",
        },
    ]
    minutes = {("pt1", "sh_warm"): 12.0, ("pt1", "sh_cold"): 20.0}

    planned = planner.plan_tonight(bundles, reqs, minutes, max_trips=1)
    baseline = planner.first_come(bundles, reqs, minutes, max_trips=1)
    assert planned == [("b1", "r_cold")]
    assert baseline == [("b1", "r_warm")]

    gaps = planner.compute_gaps(reqs, planned, bundles, {"b1": bundles[0]})
    assert len(gaps) == 1 and gaps[0]["request_id"] == "r_warm"
    assert gaps[0]["reason"] == "No matching stock available"


def test_on_your_way_and_stop_order():
    bundles = [
        {"bundle_id": "b1", "point_id": "pt1", "item_type": "BLANKET", "quantity": 10},
        {"bundle_id": "b2", "point_id": "pt_far", "item_type": "BLANKET", "quantity": 10},
    ]
    reqs = [
        {"request_id": "r1", "shelter_id": "sh1", "item_type": "BLANKET", "quantity_remaining": 15, "urgency": 0.8}
    ]
    t = {
        ("start", "end"): 20,
        ("start", "pt1"): 8,
        ("pt1", "sh1"): 10,
        ("sh1", "end"): 8,  # extra = 26 - 20 = 6 <= 10
        ("start", "pt_far"): 25,
        ("pt_far", "sh1"): 15,  # extra = 28 > 10
    }
    res = planner.on_your_way(bundles, reqs, t, max_extra=10)
    assert [m["bundle_id"] for m in res] == ["b1"]
    assert res[0]["extra_minutes"] == 6

    claims = [
        {"claim_id": "c1", "status": "CLAIMED", "pickup": "p1", "drop": "s1"},
        {"claim_id": "c2", "status": "CLAIMED", "pickup": "p2", "drop": "s2"},
    ]
    # Best order picks up p1 -> p2 -> s2 -> s1 (total 15) vs p1 -> s1 -> p2 -> s2 (total 30)
    t_stops = {
        (a, b): 20
        for a in ("start", "p1", "p2", "s1", "s2")
        for b in ("start", "p1", "p2", "s1", "s2")
    }
    t_stops.update({
        ("start", "p1"): 2, ("p1", "p2"): 3, ("p2", "s2"): 4, ("s2", "s1"): 4,
        ("p1", "s1"): 10, ("s1", "p2"): 10, ("s2", "p1"): 15,
    })
    order = planner.best_stop_order("start", claims, t_stops)
    assert [(k, cid) for k, cid, _ in order] == [
        ("pickup", "c1"), ("pickup", "c2"), ("drop", "c2"), ("drop", "c1")
    ]

    with pytest.raises(ValueError, match="TOO_MANY_STOPS"):
        planner.best_stop_order("start", claims + [{"claim_id": "c3", "status": "CLAIMED", "pickup": "p1", "drop": "s1"}], t_stops)


def test_roads_cache_and_fallback():
    travel_tbl = Mock()
    future_ttl = int(time.time()) + 1000
    travel_tbl.get_item.return_value = {
        "Item": {"pair_key": "pt1#sh1", "minutes": Decimal("14.5"), "estimated": False, "ttl": future_ttl}
    }
    routes_client = Mock()
    mins, est = roads.cached_point_to_shelter_minutes(
        [{"point_id": "pt1", "lat": 18.51, "lng": 73.81}],
        [{"shelter_id": "sh1", "lat": 18.53, "lng": 73.85}],
        travel_tbl,
        routes_client=routes_client,
    )
    assert mins[("pt1", "sh1")] == 14.5 and est is False
    routes_client.calculate_route_matrix.assert_not_called()

    # Fallback when geo-routes raises an exception, and DepartureTime passes ISO string
    routes_client.calculate_route_matrix.return_value = {"RouteMatrix": [[{"Duration": 720}]]}
    dt = datetime(2026, 12, 20, 14, 0, tzinfo=timezone.utc)
    mins_dt, est_dt = roads.minutes_between(
        [("pt1", 73.81, 18.51)], [("sh1", 73.85, 18.53)], departure_time=dt, routes_client=routes_client
    )
    assert est_dt is False and mins_dt[("pt1", "sh1")] == 12.0
    assert isinstance(routes_client.calculate_route_matrix.call_args.kwargs["DepartureTime"], str)

    routes_client.calculate_route_matrix.side_effect = RuntimeError("throttled")
    mins_fb, est_fb = roads.minutes_between(
        [("pt1", 73.81, 18.51)], [("sh1", 73.85, 18.53)], routes_client=routes_client
    )
    assert est_fb is True and mins_fb[("pt1", "sh1")] > 0


def test_planner_handler_roles_fairness_and_on_route():
    now_iso = datetime.now(timezone.utc).isoformat()
    old_iso = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    old_date = (datetime.now(planner.IST).date() - timedelta(days=2)).isoformat()
    users = Mock()
    points = Mock()
    points.scan.return_value = {
        "Items": [{"point_id": "pt1", "name": "Hub 1", "lat": Decimal("18.5074"), "lng": Decimal("73.8077"), "active": True}]
    }
    shelters = Mock()
    shelters.scan.return_value = {
        "Items": [
            {"shelter_id": "sh_recent", "name": "Recent", "lat": Decimal("18.5308"), "lng": Decimal("73.8475"), "tonight_min_c": Decimal("12"), "last_served_date": datetime.now(planner.IST).date().isoformat(), "active": True},
            {"shelter_id": "sh_skipped", "name": "Skipped", "lat": Decimal("18.5308"), "lng": Decimal("73.8475"), "tonight_min_c": Decimal("12"), "last_served_date": old_date, "active": True},
        ]
    }
    bundles = Mock()
    bundles.query.return_value = {
        "Items": [{"bundle_id": "b1", "point_id": "pt1", "item_type": "BLANKET", "quantity": Decimal("10"), "is_demo": False, "created_at": now_iso}]
    }
    requests = Mock()
    requests.query.return_value = {
        "Items": [
            {"request_id": "r_recent", "shelter_id": "sh_recent", "item_type": "BLANKET", "quantity_remaining": Decimal("10"), "is_demo": False, "created_at": now_iso},
            {"request_id": "r_skipped", "shelter_id": "sh_skipped", "item_type": "BLANKET", "quantity_remaining": Decimal("10"), "is_demo": False, "created_at": old_iso},
        ]
    }
    claims = Mock()
    claims.query.return_value = {"Items": []}
    travel_times = Mock()
    travel_times.get_item.return_value = {}
    routes_client = Mock()
    routes_client.calculate_route_matrix.return_value = {
        "RouteMatrix": [[{"Duration": 600}, {"Duration": 600}]]
    }

    # Caretaker denied
    users.get_item.return_value = {"Item": {"user_id": "s1", "role": "SHELTER", "shelter_id": "sh_recent"}}
    assert planner_app.handle(make_event("GET /plan", "s1"), users, points, shelters, bundles, requests, claims, travel_times, routes_client=routes_client)["statusCode"] == 403

    # Coordinator gets baseline + fairness reason picks sh_skipped first
    users.get_item.return_value = {"Item": {"user_id": "c1", "role": "COORDINATOR"}}
    resp = planner_app.handle(make_event("GET /plan", "c1", query={"trips": "1"}), users, points, shelters, bundles, requests, claims, travel_times, routes_client=routes_client)
    assert resp["statusCode"] == 200
    body = json.loads(resp["body"])
    assert body["plan"][0]["shelter_id"] == "sh_skipped"
    assert "Not served for 2 days" in body["plan"][0]["reason"]
    assert "baseline" in body and len(body["gaps"]) == 1

    # Volunteer POST /plan/on-route
    users.get_item.return_value = {"Item": {"user_id": "v1", "role": "VOLUNTEER"}}
    routes_client.calculate_route_matrix.side_effect = [
        {"RouteMatrix": [[{"Duration": 300}, {"Duration": 1200}]]},  # start -> pt1 (5m), end (20m)
        {"RouteMatrix": [[{"Duration": 600}, {"Duration": 600}]]},   # pt1 -> sh_recent (10m), sh_skipped (10m)
        {"RouteMatrix": [[{"Duration": 360}], [{"Duration": 360}]]},  # sh_recent -> end (6m), sh_skipped -> end (6m)
    ]
    on_resp = planner_app.handle(
        make_event("POST /plan/on-route", "v1", {"start": {"lat": 18.50, "lng": 73.80}, "end": {"lat": 18.52, "lng": 73.90}}),
        users, points, shelters, bundles, requests, claims, travel_times, routes_client=routes_client,
    )
    assert on_resp["statusCode"] == 200
    on_body = json.loads(on_resp["body"])
    assert len(on_body["items"]) == 2
    assert on_body["direct_minutes"] == 20
    assert on_body["items"][0]["extra_minutes"] == 1  # 5 + 10 + 6 - 20 = 1
    assert on_body["items"][0]["detour_minutes"] == 21
    assert on_body["items"][0]["pickup_minutes"] == 5
