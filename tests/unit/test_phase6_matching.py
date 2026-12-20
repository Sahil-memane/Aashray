import importlib.util
import json
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/layers/common"))

from aashray import db, scoring  # noqa: E402


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


matches_app = load("matches_app", "backend/functions/matches/app.py")
weather_app = load("weather_app", "backend/functions/weather/app.py")


# ------------------------------------------------------------------ scoring boundaries

@pytest.mark.parametrize("temp,expected", [
    (18, 0.0), (25, 0.0), (12, 0.5), (6, 1.0), (-5, 1.0), (None, 0.5), (8, 10 / 12), (Decimal("14"), 4 / 12),
])
def test_coldness(temp, expected):
    assert scoring.coldness(temp) == pytest.approx(expected)


def test_warm_night_keeps_the_urgency_floor_so_scores_are_not_zero():
    assert scoring.urgency(30) == 0.1
    assert scoring.score(10, scoring.urgency(30), 20) > 0


def test_plan_worked_example_colder_shelter_wins_despite_longer_trip():
    cold = scoring.score(10, scoring.urgency(8), 25)
    warm = scoring.score(10, scoring.urgency(14), 12)
    assert cold == pytest.approx(0.33, abs=0.005)
    assert warm == pytest.approx(0.28, abs=0.005)
    assert cold > warm


def test_short_trips_are_floored_at_ten_minutes():
    assert scoring.score(10, 1.0, 2) == scoring.score(10, 1.0, 10) == 1.0
    assert scoring.score(10, 1.0, 20) == 0.5


def test_zero_units_score_zero():
    assert scoring.score(0, 1.0, 15) == 0


def test_haversine_known_distances():
    assert scoring.haversine_km(18.5, 73.8, 18.5, 73.8) == 0
    assert 3.5 < scoring.haversine_km(18.5308, 73.8475, 18.5529, 73.8797) < 4.5  # Shivajinagar to Yerwada
    assert 115 < scoring.haversine_km(18.5204, 73.8567, 19.0760, 72.8777) < 125  # Pune to Mumbai


def shelter(sid, temp=None, lat=18.53, lng=73.85):
    s = {"shelter_id": sid, "name": f"Shelter {sid}", "lat": Decimal(str(lat)), "lng": Decimal(str(lng)), "active": True}
    if temp is not None:
        s["tonight_min_c"] = Decimal(str(temp))
    return s


POINT = {"point_id": "pt1", "name": "Hub", "lat": Decimal("18.53"), "lng": Decimal("73.85"), "active": True}


def bundle(bid="b1", qty=10, item="BLANKET"):
    return {"bundle_id": bid, "point_id": "pt1", "item_type": item, "quantity": qty}


def need(rid, sid, remaining=10, item="BLANKET"):
    return {"request_id": rid, "shelter_id": sid, "item_type": item, "quantity_remaining": remaining}


def test_ranking_excludes_ineligible_pairs():
    shelters = [shelter("a", 9)]
    ranked = scoring.rank_matches(
        [bundle("ok"), bundle("big", qty=20), bundle("wrong", item="SWEATER")],
        [need("r1", "a", 10), need("zero", "a", 0), need("negative", "a", -3), need("nobody", "ghost")],
        shelters, [POINT])
    assert [(m["bundle_id"], m["request_id"]) for m in ranked] == [("ok", "r1")]


def test_far_pair_scores_lower_and_shows_long_estimated_trip():
    shelters = [shelter("near", 9, 18.54, 73.85), shelter("far", 9, 18.54 + 0.2, 73.85)]  # about 22 km further
    ranked = scoring.rank_matches([bundle()], [need("r_near", "near"), need("r_far", "far")], shelters, [POINT])
    assert [m["shelter_id"] for m in ranked] == ["near", "far"]
    far = ranked[1]
    assert far["distance_km"] > 15 and far["trip_minutes"] > 50 and far["estimated"] is True
    assert far["score"] < ranked[0]["score"]


def test_volunteer_location_adds_the_leg_to_the_pickup():
    shelters = [shelter("a", 9, 18.54, 73.85)]
    without = scoring.rank_matches([bundle()], [need("r1", "a")], shelters, [POINT])[0]
    near_me = scoring.rank_matches([bundle()], [need("r1", "a")], shelters, [POINT], origin=(18.53, 73.85))[0]
    far_me = scoring.rank_matches([bundle()], [need("r1", "a")], shelters, [POINT], origin=(18.9, 73.85))[0]
    assert near_me["distance_km"] == without["distance_km"]
    assert far_me["distance_km"] > near_me["distance_km"] and far_me["score"] < near_me["score"]


def test_missing_forecast_is_neutral_and_says_so():
    m = scoring.rank_matches([bundle()], [need("r1", "a")], [shelter("a")], [POINT])[0]
    assert m["tonight_min_c"] is None and "no forecast yet" in m["reason"]
    assert m["score"] == pytest.approx(10 * 0.5 / 10, abs=0.01)


def test_reason_matches_the_plan_format_and_ties_are_deterministic():
    m = scoring.rank_matches([bundle()], [need("r1", "a", 20)], [shelter("a", 9)], [POINT])[0]
    assert m["reason"].startswith("9°C tonight, 20 blankets short, ")
    tied = scoring.rank_matches([bundle("b1"), bundle("b2")], [need("r1", "a", 10)], [shelter("a", 9)], [POINT])
    assert [t["bundle_id"] for t in tied] == [t["bundle_id"] for t in scoring.rank_matches(
        [bundle("b2"), bundle("b1")], [need("r1", "a", 10)], [shelter("a", 9)], [POINT])]


def test_only_twenty_matches_are_returned():
    shelters = [shelter(f"s{i}", 9) for i in range(30)]
    ranked = scoring.rank_matches([bundle()], [need(f"r{i}", f"s{i}") for i in range(30)], shelters, [POINT])
    assert len(ranked) == 20


# ------------------------------------------------------------------ weather

def at(hour, minute=0):  # a UTC instant that is the given IST wall-clock hour on 20 Dec 2026
    ist = datetime(2026, 12, 20, hour, minute, tzinfo=weather_app.IST)
    return ist.astimezone(timezone.utc)


PAYLOAD = {"daily": {"temperature_2m_min": [11.5, 7.2]}}


@pytest.mark.parametrize("hour,expected", [(0, 11.5), (2, 11.5), (5, 11.5), (6, 7.2), (14, 7.2), (23, 7.2)])
def test_tonight_uses_the_right_daily_entry(hour, expected):
    assert weather_app.tonight_low(PAYLOAD, at(hour, 30 if hour == 5 else 0)) == expected


@pytest.mark.parametrize("bad", [
    {"daily": {"temperature_2m_min": [None, None]}}, {"daily": {"temperature_2m_min": [5]}},
    {"daily": {"temperature_2m_min": ["x", "y"]}}, {"daily": {}}, {},
])
def test_tonight_rejects_unusable_forecasts(bad):
    with pytest.raises((ValueError, KeyError, IndexError, TypeError)):
        weather_app.tonight_low(bad, at(14))


@pytest.fixture
def world(monkeypatch):
    for key, value in {"AWS_DEFAULT_REGION": "ap-south-1", "AWS_ACCESS_KEY_ID": "test",
                       "AWS_SECRET_ACCESS_KEY": "test"}.items():
        monkeypatch.setenv(key, value)
    with mock_aws():
        db.get_ddb.cache_clear()
        ddb = boto3.resource("dynamodb")

        def make(name, pk, gsis=()):
            attrs = {pk} | {a["AttributeName"] for g in gsis for a in g["KeySchema"]}
            kwargs = {"GlobalSecondaryIndexes": list(gsis)} if gsis else {}
            return ddb.create_table(
                TableName=name, BillingMode="PAY_PER_REQUEST",
                KeySchema=[{"AttributeName": pk, "KeyType": "HASH"}],
                AttributeDefinitions=[{"AttributeName": a, "AttributeType": "S"} for a in attrs], **kwargs)

        def gsi(name, pk, sk):
            return {"IndexName": name, "Projection": {"ProjectionType": "ALL"},
                    "KeySchema": [{"AttributeName": pk, "KeyType": "HASH"}, {"AttributeName": sk, "KeyType": "RANGE"}]}

        t = {"users": make("Users", "user_id"), "shelters": make("Shelters", "shelter_id"),
             "points": make("Points", "point_id"),
             "bundles": make("Bundles", "bundle_id", [gsi("status-point-index", "status", "point_id")]),
             "requests": make("Requests", "request_id", [gsi("status-created-index", "status", "created_at")])}
        for uid, role in (("v1", "VOLUNTEER"), ("c1", "COORDINATOR"), ("s1", "SHELTER")):
            t["users"].put_item(Item={"user_id": uid, "role": role, **({"shelter_id": "sh_cold"} if uid == "s1" else {})})
        yield t
        db.get_ddb.cache_clear()


def put_shelter(t, sid, temp=None, lat=18.53, active=True):
    t["shelters"].put_item(Item={**shelter(sid, temp, lat=lat), "active": active})


def test_refresh_updates_shelters_and_keeps_old_value_on_failure(world):
    put_shelter(world, "good", 20, lat=18.50)
    put_shelter(world, "offline", 15, lat=18.51)
    put_shelter(world, "garbage", 13, lat=18.52)
    put_shelter(world, "inactive", 10, lat=18.53, active=False)
    replies = {18.5: PAYLOAD, 18.51: OSError("network down"), 18.52: {"daily": {"temperature_2m_min": [None, None]}}}

    def fetch(lat, lng):
        reply = replies[round(lat, 2)]
        if isinstance(reply, Exception):
            raise reply
        return reply

    assert weather_app.refresh(world["shelters"], fetch=fetch, now=at(14)) == {"updated": 1, "failed": 2, "skipped": 1}
    rows = {s["shelter_id"]: s for s in world["shelters"].scan()["Items"]}
    assert float(rows["good"]["tonight_min_c"]) == 7.2 and "forecast_updated_at" in rows["good"]
    for name, old in (("offline", 15), ("garbage", 13), ("inactive", 10)):
        assert float(rows[name]["tonight_min_c"]) == old and "forecast_updated_at" not in rows[name]


def test_refresh_does_not_resurrect_a_deleted_shelter(world):
    put_shelter(world, "gone")
    def fetch(lat, lng):
        world["shelters"].delete_item(Key={"shelter_id": "gone"})
        return PAYLOAD
    result = weather_app.refresh(world["shelters"], fetch=fetch, now=at(14))
    assert result["failed"] == 0 and world["shelters"].scan()["Count"] == 0


# ------------------------------------------------------------------ GET /matches

def event(sub, **query):
    return {"routeKey": "GET /matches", "queryStringParameters": query or None,
            "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}}}


def get(world, sub="v1", **query):
    resp = matches_app.handle(event(sub, **query), world["users"], world["shelters"], world["points"],
                              world["bundles"], world["requests"])
    return resp["statusCode"], json.loads(resp["body"])


def seed_market(world):
    world["points"].put_item(Item=POINT)
    world["bundles"].put_item(Item={**bundle("b1"), "status": "AVAILABLE", "is_demo": False})
    world["bundles"].put_item(Item={**bundle("b_demo"), "status": "AVAILABLE", "is_demo": True})
    world["bundles"].put_item(Item={**bundle("b_taken"), "status": "CLAIMED", "is_demo": False})
    put_shelter(world, "warm", 14); put_shelter(world, "cold", 8)  # same coordinates: distance is equal
    for rid, sid, remaining, status in (("r_warm", "warm", 10, "OPEN"), ("r_cold", "cold", 10, "OPEN"),
                                        ("r_full", "cold", 0, "OPEN"), ("r_done", "cold", 10, "FULFILLED")):
        world["requests"].put_item(Item={**need(rid, sid, remaining), "status": status, "is_demo": False,
                                         "created_at": "2026-12-20T00:00:00+00:00"})


def test_colder_shelter_ranks_first_with_a_visible_reason(world):
    seed_market(world)
    status, body = get(world)
    assert status == 200 and body["located"] is False
    assert [m["request_id"] for m in body["items"]] == ["r_cold", "r_warm"]
    top = body["items"][0]
    assert "8°C tonight" in top["reason"] and top["score"] > body["items"][1]["score"]
    assert {m["bundle_id"] for m in body["items"]} == {"b1"}  # demo and claimed bundles never appear
    assert top["estimated"] is True and "handoff_code" not in top


def test_location_is_optional_and_validated(world):
    seed_market(world)
    status, body = get(world, lat="18.52", lng="73.85")
    assert status == 200 and body["located"] is True
    for bad in ({"lat": "18.5"}, {"lng": "73.8"}, {"lat": "abc", "lng": "73"}, {"lat": "95", "lng": "73"},
                {"lat": "18", "lng": "181"}, {"lat": "nan", "lng": "73"}):
        assert get(world, **bad)[0] == 400, bad


def test_matches_are_for_volunteers_and_coordinators_only(world):
    seed_market(world)
    assert get(world, "s1")[0] == 403
    assert get(world, "c1")[0] == 200


def test_no_stock_or_no_need_gives_an_empty_list(world):
    assert get(world) == (200, {"items": [], "located": False})
