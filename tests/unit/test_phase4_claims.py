import importlib.util
import json
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/layers/common"))

from aashray import claims as claims_logic  # noqa: E402
from aashray import db  # noqa: E402
from aashray.http import ApiError  # noqa: E402


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


claims_app = load("claims_app", "backend/functions/claims/app.py")
demo_app = load("demo_app", "backend/functions/demo/app.py")


def gsi(name, pk, sk):
    return {"IndexName": name, "Projection": {"ProjectionType": "ALL"},
            "KeySchema": [{"AttributeName": pk, "KeyType": "HASH"},
                          {"AttributeName": sk, "KeyType": "RANGE"}]}


@pytest.fixture
def tables(monkeypatch):
    for key, value in {"AWS_DEFAULT_REGION": "ap-south-1", "AWS_ACCESS_KEY_ID": "test",
                       "AWS_SECRET_ACCESS_KEY": "test"}.items():
        monkeypatch.setenv(key, value)
    with mock_aws():
        db.get_ddb.cache_clear()
        ddb = boto3.resource("dynamodb")

        def make(name, pk, extra=(), gsis=()):
            attrs = {pk} | {a for g in gsis for a in (g["KeySchema"][0]["AttributeName"],
                                                      g["KeySchema"][1]["AttributeName"])}
            kwargs = {"GlobalSecondaryIndexes": list(gsis)} if gsis else {}
            return ddb.create_table(
                TableName=name, BillingMode="PAY_PER_REQUEST",
                KeySchema=[{"AttributeName": pk, "KeyType": "HASH"}],
                AttributeDefinitions=[{"AttributeName": a, "AttributeType": "S"} for a in attrs],
                **kwargs)

        t = {
            "users": make("Users", "user_id"),
            "bundles": make("Bundles", "bundle_id"),
            "requests": make("Requests", "request_id", gsis=[
                gsi("shelter-created-index", "shelter_id", "created_at")]),
            "claims": make("Claims", "claim_id", gsis=[
                gsi("volunteer-created-index", "volunteer_id", "created_at"),
                gsi("request-status-index", "request_id", "status"),
                gsi("status-expiry-index", "status", "expires_at")]),
        }
        # moto copies the whole table before a transaction and restores it on failure, with no
        # locking, so concurrent losers can erase a winner's write. Real DynamoDB transactions are
        # atomic and isolated, so serialize them here. This tests our logic, not AWS contention;
        # the genuine race proof is "Break it" on the deployed stack.
        client, lock = db.get_ddb().meta.client, threading.Lock()
        real_transact = client.transact_write_items

        def serialized(**kwargs):
            with lock:
                return real_transact(**kwargs)

        client.transact_write_items = serialized
        yield t
        db.get_ddb.cache_clear()


def add_bundle(t, bundle_id="b1", qty=10, item="BLANKET", demo=False):
    t["bundles"].put_item(Item={"bundle_id": bundle_id, "point_id": "pt1", "item_type": item,
                                "quantity": qty, "status": "AVAILABLE", "is_demo": demo, "version": 1})


def add_request(t, request_id="r1", needed=10, item="BLANKET"):
    t["requests"].put_item(Item={
        "request_id": request_id, "shelter_id": "sh1", "item_type": item, "quantity_needed": needed,
        "quantity_committed": 0, "quantity_delivered": 0, "quantity_remaining": needed,
        "status": "OPEN", "is_demo": False, "version": 1, "created_at": "2026-12-20T00:00:00+00:00"})


def trio(t):
    return (t["bundles"], t["requests"], t["claims"])


def claim(t, volunteer="v1", key="k1", bundle="b1", request="r1"):
    return claims_logic.create_claim(volunteer, key, bundle, request, tables=trio(t), backoff=0.001)


def test_successful_claim_moves_bundle_and_request(tables):
    add_bundle(tables); add_request(tables)
    status, c = claim(tables)
    assert status == 201 and c["status"] == "CLAIMED" and len(c["handoff_code"]) == 4
    bundle = tables["bundles"].get_item(Key={"bundle_id": "b1"})["Item"]
    req = tables["requests"].get_item(Key={"request_id": "r1"})["Item"]
    assert (bundle["status"], bundle["active_claim_id"]) == ("CLAIMED", c["claim_id"])
    assert (req["quantity_remaining"], req["quantity_committed"]) == (0, 10)
    assert bundle["version"] == 2 and req["version"] == 2


def test_same_key_replays_without_a_second_claim(tables):
    add_bundle(tables); add_request(tables)
    first = claim(tables)
    status, again = claim(tables)
    assert status == 200 and again["claim_id"] == first[1]["claim_id"]
    assert tables["claims"].scan()["Count"] == 1
    assert tables["requests"].get_item(Key={"request_id": "r1"})["Item"]["quantity_committed"] == 10


def test_same_key_for_a_different_bundle_is_rejected(tables):
    add_bundle(tables); add_bundle(tables, "b2"); add_request(tables)
    claim(tables)
    with pytest.raises(ApiError) as error:
        claim(tables, bundle="b2")
    assert (error.value.status, error.value.code) == (422, "KEY_REUSED")


def test_second_volunteer_gets_bundle_taken(tables):
    add_bundle(tables); add_request(tables)
    claim(tables, "v1", "k1")
    with pytest.raises(ApiError) as error:
        claim(tables, "v2", "k2")
    assert (error.value.status, error.value.code) == (409, "BUNDLE_TAKEN")
    assert tables["claims"].scan()["Count"] == 1


def test_committed_never_exceeds_need_when_bundles_race_for_it(tables):
    add_bundle(tables, "b1", 10); add_bundle(tables, "b2", 10); add_request(tables, needed=10)
    claim(tables, "v1", "k1", bundle="b1")
    with pytest.raises(ApiError) as error:
        claim(tables, "v2", "k2", bundle="b2")
    assert error.value.code == "NEED_ALREADY_MET"
    req = tables["requests"].get_item(Key={"request_id": "r1"})["Item"]
    assert req["quantity_committed"] == 10 and req["quantity_remaining"] == 0
    assert tables["bundles"].get_item(Key={"bundle_id": "b2"})["Item"]["status"] == "AVAILABLE"


@pytest.mark.parametrize("bundle,request_id,code,status", [
    ("b_missing", "r1", "NOT_FOUND", 404),
    ("b1", "r_missing", "NOT_FOUND", 404),
    ("b_jacket", "r1", "ITEM_MISMATCH", 422),
    ("b_demo", "r1", "NOT_FOUND", 404),
])
def test_validation_errors(tables, bundle, request_id, code, status):
    add_bundle(tables); add_bundle(tables, "b_jacket", item="SWEATER"); add_bundle(tables, "b_demo", demo=True)
    add_request(tables)
    with pytest.raises(ApiError) as error:
        claim(tables, bundle=bundle, request=request_id)
    assert (error.value.status, error.value.code) == (status, code)


def test_fifty_threads_on_one_bundle_produce_one_claim(tables):
    add_bundle(tables); add_request(tables)

    def attempt(i):
        try:
            return claims_logic.create_claim(f"v{i}", f"k{i}", "b1", "r1", tables=trio(tables),
                                             backoff=0.001)[0]
        except ApiError as error:
            return error.status

    with ThreadPoolExecutor(max_workers=50) as pool:
        results = list(pool.map(attempt, range(50)))
    assert results.count(201) == 1
    assert set(results) <= {201, 409, 429}
    assert tables["claims"].scan()["Count"] == 1
    req = tables["requests"].get_item(Key={"request_id": "r1"})["Item"]
    assert req["quantity_committed"] == 10


def event(route, sub, body=None, headers=None):
    ev = {"routeKey": route, "headers": headers or {},
          "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}}}
    if body is not None:
        ev["body"] = json.dumps(body)
    return ev


def add_user(t, user_id, role, **extra):
    t["users"].put_item(Item={"user_id": user_id, "role": role, **extra})


def post(app, t, ev):
    resp = app.handle(ev, t["users"], t["bundles"], t["requests"], t["claims"])
    return resp["statusCode"], json.loads(resp["body"])


def test_claim_endpoint_hides_code_and_enforces_rules(tables):
    add_bundle(tables); add_request(tables)
    add_user(tables, "v1", "VOLUNTEER"); add_user(tables, "s1", "SHELTER", shelter_id="sh1")
    add_user(tables, "c1", "COORDINATOR")
    body = {"bundle_id": "b1", "request_id": "r1"}
    key = {"idempotency-key": str(uuid.uuid4())}

    assert post(claims_app, tables, event("POST /claims", "v1", body))[0] == 400  # no key
    assert post(claims_app, tables, event("POST /claims", "v1", {"bundle_id": "b1"}, key))[0] == 400
    assert post(claims_app, tables, event("POST /claims", "s1", body, key))[0] == 403

    status, created = post(claims_app, tables, event("POST /claims", "v1", body, key))
    assert status == 201 and "handoff_code" not in created
    status, replay = post(claims_app, tables, event("POST /claims", "v1", body, key))
    assert status == 200 and "handoff_code" not in replay and replay["claim_id"] == created["claim_id"]
    assert post(claims_app, tables, event("POST /claims", "v1", body,
                                          {"idempotency-key": "other"}))[1]["error"]["code"] == "BUNDLE_TAKEN"


def test_stress_is_coordinator_only_and_validates_attempts(tables):
    add_user(tables, "v1", "VOLUNTEER"); add_user(tables, "c1", "COORDINATOR")
    assert post(demo_app, tables, event("POST /demo/stress", "v1", {"attempts": 10}))[0] == 403
    assert post(demo_app, tables, event("POST /demo/stress", "c1", {"attempts": 1}))[0] == 400
    assert post(demo_app, tables, event("POST /demo/stress", "c1", {"attempts": 501}))[0] == 400


def test_stress_run_has_one_winner_is_verified_and_stays_hidden(tables):
    add_user(tables, "c1", "COORDINATOR")
    status, result = post(demo_app, tables, event("POST /demo/stress", "c1", {"attempts": 60}))
    assert status == 200
    assert (result["winners"], result["errors"], result["double_bookings"]) == (1, 0, 0)
    assert result["winners"] + result["rejected"] + result["throttled"] == 60
    assert result["verified"] is True
    assert len(result["cohort"]) == 10
    assert result["winner"] is not None and result["winner"]["http_status"] == 201
    assert result["demo_bundle"]["final_status"] == "CLAIMED"
    assert result["demo_bundle"]["final_version"] == 2
    assert result["demo_bundle"]["request_remaining_after"] == 0
    assert tables["users"].get_item(Key={"user_id": "LOCK#demo"}).get("Item") is None  # lock freed
    assert all(b["is_demo"] for b in tables["bundles"].scan()["Items"])


def test_stress_refuses_a_second_run_while_locked(tables):
    add_user(tables, "c1", "COORDINATOR")
    tables["users"].put_item(Item={"user_id": "LOCK#demo", "expires_at": int(time.time()) + 30})
    status, body = post(demo_app, tables, event("POST /demo/stress", "c1", {"attempts": 5}))
    assert (status, body["error"]["code"]) == (429, "DEMO_RUNNING")
    assert tables["users"].get_item(Key={"user_id": "LOCK#demo"}).get("Item")  # still held by the other run
    tables["users"].put_item(Item={"user_id": "LOCK#demo", "expires_at": int(time.time()) - 5})
    assert post(demo_app, tables, event("POST /demo/stress", "c1", {"attempts": 5}))[0] == 200  # expired lock reusable
