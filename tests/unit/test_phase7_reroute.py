import json
import threading
import time
from decimal import Decimal
from unittest.mock import Mock

import boto3
import pytest
from boto3.dynamodb.conditions import Key
from moto import mock_aws
from test_phase4_claims import gsi, load  # noqa: F401

from aashray import claims as claims_logic
from aashray import db, notify
from aashray.http import ApiError

reroute = load("reroute_app", "backend/functions/reroute/app.py")
requests_app = load("requests_app7", "backend/functions/requests/app.py")
notifications_app = load("notifications_app", "backend/functions/notifications/app.py")


@pytest.fixture
def w(monkeypatch):
    for key, value in {"AWS_DEFAULT_REGION": "ap-south-1", "AWS_ACCESS_KEY_ID": "test",
                       "AWS_SECRET_ACCESS_KEY": "test", "BUNDLES_TABLE": "Bundles", "REQUESTS_TABLE": "Requests",
                       "CLAIMS_TABLE": "Claims", "SHELTERS_TABLE": "Shelters", "COLLECTION_POINTS_TABLE": "Points",
                       "NOTIFICATIONS_TABLE": "Notifications"}.items():
        monkeypatch.setenv(key, value)
    monkeypatch.delenv("ALERT_TOPIC_ARN", raising=False)
    with mock_aws():
        db.get_ddb.cache_clear()
        ddb = boto3.resource("dynamodb")

        def make(name, pk, sk=None, gsis=()):
            attrs = {pk} | ({sk} if sk else set()) | {a["AttributeName"] for g in gsis for a in g["KeySchema"]}
            schema = [{"AttributeName": pk, "KeyType": "HASH"}] + ([{"AttributeName": sk, "KeyType": "RANGE"}] if sk else [])
            kwargs = {"GlobalSecondaryIndexes": list(gsis)} if gsis else {}
            return ddb.create_table(TableName=name, BillingMode="PAY_PER_REQUEST", KeySchema=schema,
                                    AttributeDefinitions=[{"AttributeName": a, "AttributeType": "S"} for a in attrs], **kwargs)

        t = {
            "users": make("Users", "user_id"), "shelters": make("Shelters", "shelter_id"),
            "points": make("Points", "point_id"),
            "bundles": make("Bundles", "bundle_id", gsis=[gsi("status-point-index", "status", "point_id")]),
            "requests": make("Requests", "request_id", gsis=[gsi("status-created-index", "status", "created_at"),
                                                             gsi("shelter-created-index", "shelter_id", "created_at")]),
            "claims": make("Claims", "claim_id", gsis=[gsi("volunteer-created-index", "volunteer_id", "created_at"),
                                                       gsi("request-status-index", "request_id", "status"),
                                                       gsi("status-expiry-index", "status", "expires_at")]),
            "notifications": make("Notifications", "user_id", "sort_key"),
        }
        client, lock = db.get_ddb().meta.client, threading.Lock()
        real = client.transact_write_items

        def serialized(**kwargs):  # DynamoDB transactions are atomic and isolated; moto's are not
            with lock:
                return real(**kwargs)

        client.transact_write_items = serialized
        t["points"].put_item(Item={"point_id": "pt1", "name": "Hub", "lat": Decimal("18.53"),
                                   "lng": Decimal("73.85"), "active": True})
        for uid, role in (("v1", "VOLUNTEER"), ("v2", "VOLUNTEER"), ("c1", "COORDINATOR")):
            t["users"].put_item(Item={"user_id": uid, "role": role})
        yield t
        db.get_ddb.cache_clear()


def shelter(w, sid, temp=None, name=None):
    item = {"shelter_id": sid, "name": name or f"Shelter {sid}", "lat": Decimal("18.53"),
            "lng": Decimal("73.85"), "active": True}
    if temp is not None:
        item["tonight_min_c"] = Decimal(str(temp))
    w["shelters"].put_item(Item=item)


def request(w, rid, sid, needed=10, item="BLANKET", remaining=None, demo=False):
    w["requests"].put_item(Item={
        "request_id": rid, "shelter_id": sid, "item_type": item, "quantity_needed": needed,
        "quantity_committed": 0, "quantity_delivered": 0,
        "quantity_remaining": needed if remaining is None else remaining,
        "status": "OPEN", "is_demo": demo, "version": 1, "created_at": "2026-12-20T00:00:00+00:00"})


def bundle(w, bid, qty=10, item="BLANKET"):
    w["bundles"].put_item(Item={"bundle_id": bid, "point_id": "pt1", "item_type": item, "quantity": qty,
                                "status": "AVAILABLE", "is_demo": False, "version": 1})


def claim(w, volunteer, bid, rid, created=None):
    c = claims_logic.create_claim(volunteer, f"key-{bid}-{rid}", bid, rid, tables=trio(w), backoff=0.001)[1]
    if created:
        w["claims"].update_item(Key={"claim_id": c["claim_id"]}, UpdateExpression="SET created_at = :c",
                                ExpressionAttributeValues={":c": created})
    return c


def trio(w):
    return (w["bundles"], w["requests"], w["claims"])


def pick_up(w, c):
    return claims_logic.pickup_claim(c["claim_id"], c["volunteer_id"], tables=trio(w), backoff=0.001)


def lower(w, rid, needed):
    """Lower a shelter's need through the real PATCH handler, as a coordinator."""
    version = w["requests"].get_item(Key={"request_id": rid})["Item"]["version"]
    ev = {"routeKey": "PATCH /requests/{id}", "pathParameters": {"id": rid},
          "body": json.dumps({"quantity_needed": needed, "version": int(version)}),
          "requestContext": {"authorizer": {"jwt": {"claims": {"sub": "c1", "token_use": "access"}}}}}
    resp = requests_app.handle(ev, w["users"], w["shelters"], w["requests"])
    assert resp["statusCode"] == 200, resp["body"]
    return json.loads(resp["body"])


def deps(w, publish=None):
    return reroute.Deps(w["bundles"], w["requests"], w["claims"], w["shelters"], w["points"],
                        w["notifications"], publish=publish or Mock())


def row(w, name, key, value):
    return w[name].get_item(Key={key: value})["Item"]


def inbox(w, user):
    return w["notifications"].query(KeyConditionExpression=Key("user_id").eq(user))["Items"]


def conserved(w, rid):
    r = row(w, "requests", "request_id", rid)
    return int(r["quantity_committed"]) + int(r["quantity_delivered"]) + int(r["quantity_remaining"]) == int(r["quantity_needed"])


# ---------------------------------------------------------------- the four plan cases

def test_need_lowered_before_pickup_releases_the_claim(w):
    shelter(w, "sh1"); request(w, "r1", "sh1", 10); bundle(w, "b1")
    c = claim(w, "v1", "b1", "r1")
    assert lower(w, "r1", 5)["reroute_triggered"] is True
    publish = Mock()
    assert reroute.reroute_request("r1", deps(w, publish)) == {"released": 1, "moved": 0, "flagged": 0, "stale": 0}
    assert row(w, "claims", "claim_id", c["claim_id"])["status"] == "RELEASED"
    b = row(w, "bundles", "bundle_id", "b1")
    assert b["status"] == "AVAILABLE" and "active_claim_id" not in b
    r = row(w, "requests", "request_id", "r1")
    assert (r["quantity_committed"], r["quantity_remaining"]) == (0, 5) and conserved(w, "r1")
    [n] = inbox(w, "v1")
    assert n["type"] == "RELEASED" and n["claim_id"] == c["claim_id"] and n["read"] is False
    publish.assert_not_called()


def test_need_lowered_after_pickup_moves_the_claim_to_the_best_other_request(w):
    shelter(w, "sh1", 16, "Warm Home"); shelter(w, "sh2", 8, "Cold Camp")
    request(w, "r1", "sh1", 10); request(w, "r2", "sh2", 10); bundle(w, "b1")
    c = claim(w, "v1", "b1", "r1"); pick_up(w, c)
    lower(w, "r1", 0)
    assert reroute.reroute_request("r1", deps(w)) == {"released": 0, "moved": 1, "flagged": 0, "stale": 0}
    moved = row(w, "claims", "claim_id", c["claim_id"])
    assert (moved["request_id"], moved["shelter_id"], moved["status"]) == ("r2", "sh2", "PICKED_UP")
    assert moved["handoff_code"] == c["handoff_code"]  # same code: the new caretaker sees it on their screen
    assert "8°C tonight" in moved["reroute_reason"]
    assert row(w, "bundles", "bundle_id", "b1")["status"] == "PICKED_UP"  # bundle did not move
    old, new = row(w, "requests", "request_id", "r1"), row(w, "requests", "request_id", "r2")
    assert (old["quantity_committed"], old["quantity_remaining"]) == (0, 0)
    assert (new["quantity_committed"], new["quantity_remaining"]) == (10, 0)
    assert conserved(w, "r1") and conserved(w, "r2")
    [n] = inbox(w, "v1")
    assert n["type"] == "REROUTE" and "Cold Camp" in n["message"] and "handoff code stays the same" in n["message"]
    assert n["can_decline"] is True  # a redirect can be declined; a flagged delivery cannot
    # the volunteer can still finish the delivery, now to the new shelter
    done = claims_logic.deliver_claim(c["claim_id"], "v1", c["handoff_code"], tables=trio(w), backoff=0.001)
    assert done["status"] == "DELIVERED"
    assert row(w, "requests", "request_id", "r2")["status"] == "FULFILLED"


def test_need_lowered_after_pickup_without_a_destination_flags_and_emails(w):
    shelter(w, "sh1", name="Only Home"); request(w, "r1", "sh1", 10); bundle(w, "b1")
    c = claim(w, "v1", "b1", "r1"); pick_up(w, c)
    lower(w, "r1", 0)
    publish = Mock()
    assert reroute.reroute_request("r1", deps(w, publish)) == {"released": 0, "moved": 0, "flagged": 1, "stale": 0}
    flagged = row(w, "claims", "claim_id", c["claim_id"])
    assert flagged["status"] == "NEEDS_ATTENTION" and "no other shelter" in flagged["reroute_reason"]
    assert row(w, "bundles", "bundle_id", "b1")["status"] == "PICKED_UP"
    publish.assert_called_once()
    assert publish.call_args.args[0] == "Aashray: delivery needs attention" and "Only Home" in publish.call_args.args[1]
    assert inbox(w, "v1")[0]["type"] == "REROUTE" and "can_decline" not in inbox(w, "v1")[0]


@pytest.mark.parametrize("scenario", ["released", "moved", "flagged"])
def test_the_same_stream_event_twice_changes_nothing(w, scenario):
    shelter(w, "sh1", 10); request(w, "r1", "sh1", 10); bundle(w, "b1")
    if scenario == "moved":
        shelter(w, "sh2", 8); request(w, "r2", "sh2", 10)
    c = claim(w, "v1", "b1", "r1")
    if scenario != "released":
        pick_up(w, c)
    lower(w, "r1", 0)
    publish = Mock()
    first = reroute.reroute_request("r1", deps(w, publish))
    snapshot = {name: w[name].scan()["Items"] for name in ("claims", "bundles", "requests")}
    notes = len(inbox(w, "v1"))
    assert sum(first.values()) == 1
    assert reroute.reroute_request("r1", deps(w, publish)) == {"released": 0, "moved": 0, "flagged": 0, "stale": 0}
    assert {name: w[name].scan()["Items"] for name in ("claims", "bundles", "requests")} == snapshot
    assert len(inbox(w, "v1")) == notes == 1
    assert publish.call_count == (1 if scenario == "flagged" else 0)


# ---------------------------------------------------------------- rules and edge cases

def test_newest_claims_are_moved_first_and_only_as_many_as_needed(w):
    shelter(w, "sh1"); request(w, "r1", "sh1", 20); bundle(w, "b1"); bundle(w, "b2")
    old = claim(w, "v1", "b1", "r1", "2026-12-20T01:00:00+00:00")
    new = claim(w, "v2", "b2", "r1", "2026-12-20T02:00:00+00:00")
    lower(w, "r1", 10)  # 10 committed too many: exactly one bundle must go
    assert reroute.reroute_request("r1", deps(w))["released"] == 1
    assert row(w, "claims", "claim_id", new["claim_id"])["status"] == "RELEASED"
    assert row(w, "claims", "claim_id", old["claim_id"])["status"] == "CLAIMED"
    assert inbox(w, "v1") == [] and len(inbox(w, "v2")) == 1


def test_need_dropped_to_zero_releases_every_claim(w):
    shelter(w, "sh1"); request(w, "r1", "sh1", 20); bundle(w, "b1"); bundle(w, "b2")
    claim(w, "v1", "b1", "r1"); claim(w, "v2", "b2", "r1")
    lower(w, "r1", 0)
    assert reroute.reroute_request("r1", deps(w))["released"] == 2
    r = row(w, "requests", "request_id", "r1")
    assert (r["quantity_committed"], r["quantity_remaining"]) == (0, 0)


def test_destination_is_the_coldest_eligible_request(w):
    shelter(w, "sh1", 10); shelter(w, "warm", 14); shelter(w, "cold", 8)
    request(w, "r1", "sh1", 5); bundle(w, "b1", 5)
    request(w, "r_warm", "warm", 10)
    request(w, "r_cold", "cold", 10)
    request(w, "r_sweater", "cold", 10, item="SWEATER")      # wrong item type
    request(w, "r_small", "cold", 10, remaining=3)           # bundle of 5 does not fit
    request(w, "r_demo", "cold", 99, demo=True)              # demo data is never a destination
    c = claim(w, "v1", "b1", "r1"); pick_up(w, c)
    lower(w, "r1", 0)
    reroute.reroute_request("r1", deps(w))
    assert row(w, "claims", "claim_id", c["claim_id"])["request_id"] == "r_cold"
    for rid in ("r_warm", "r_sweater", "r_small", "r_demo"):
        assert row(w, "requests", "request_id", rid)["quantity_committed"] == 0


def test_a_candidate_that_fills_up_first_falls_through_to_the_next(w, monkeypatch):
    shelter(w, "sh1"); shelter(w, "sh2", 8)
    request(w, "r1", "sh1", 10); request(w, "r_full", "sh2", 10, remaining=0); request(w, "r_ok", "sh2", 10)
    bundle(w, "b1")
    c = claim(w, "v1", "b1", "r1"); pick_up(w, c)
    lower(w, "r1", 0)
    stale_view = [{"request_id": "r_full", "shelter_id": "sh2", "shelter_name": "Shelter sh2", "reason": "stale"},
                  {"request_id": "r_ok", "shelter_id": "sh2", "shelter_name": "Shelter sh2", "reason": "fresh"}]
    monkeypatch.setattr(reroute, "rank_matches", lambda *a, **k: stale_view)
    assert reroute.reroute_request("r1", deps(w))["moved"] == 1
    assert row(w, "claims", "claim_id", c["claim_id"])["request_id"] == "r_ok"
    assert row(w, "requests", "request_id", "r_full")["quantity_committed"] == 0  # failed attempt wrote nothing


def test_losing_races_repeatedly_stops_instead_of_looping(w, monkeypatch):
    shelter(w, "sh1"); request(w, "r1", "sh1", 10); bundle(w, "b1")
    claim(w, "v1", "b1", "r1"); lower(w, "r1", 0)
    calls = []

    def always_lose(*args, **kwargs):
        calls.append(1)
        raise ApiError(409, "INVALID_STATE", "changed")

    monkeypatch.setattr(reroute, "release_claim", always_lose)
    result = reroute.reroute_request("r1", deps(w))
    assert result["stale"] == reroute.MAX_STALE == len(calls) and result["released"] == 0


@pytest.mark.parametrize("setup", ["demo", "positive", "missing", "zero"])
def test_requests_that_need_no_rerouting_are_left_alone(w, setup):
    shelter(w, "sh1")
    if setup == "demo":
        request(w, "r1", "sh1", 10, remaining=-5, demo=True)
    elif setup == "positive":
        request(w, "r1", "sh1", 10, remaining=4)
    elif setup == "zero":
        request(w, "r1", "sh1", 10, remaining=0)
    before = w["requests"].scan()["Items"]
    assert reroute.reroute_request("r1", deps(w)) == {"released": 0, "moved": 0, "flagged": 0, "stale": 0}
    assert w["requests"].scan()["Items"] == before


def test_stream_handler_dedupes_requests_and_skips_deletes(w):
    shelter(w, "sh1"); request(w, "r1", "sh1", 10); bundle(w, "b1")
    claim(w, "v1", "b1", "r1"); lower(w, "r1", 0)
    record = lambda name, rid: {"eventName": name, "dynamodb": {"Keys": {"request_id": {"S": rid}}}}  # noqa: E731
    event = {"Records": [record("MODIFY", "r1"), record("MODIFY", "r1"), record("REMOVE", "r_gone"), record("INSERT", "r1")]}
    assert reroute.request_ids(event) == ["r1"]
    assert reroute.handler(event, None) == {"r1": {"released": 1, "moved": 0, "flagged": 0, "stale": 0}}
    assert reroute.handler({"Records": []}, None) == {}


def test_a_failed_notification_does_not_undo_the_reroute(w):
    shelter(w, "sh1"); request(w, "r1", "sh1", 10); bundle(w, "b1")
    c = claim(w, "v1", "b1", "r1"); lower(w, "r1", 0)
    d = deps(w)
    d.notifications = Mock(put_item=Mock(side_effect=RuntimeError("table unavailable")))
    assert reroute.reroute_request("r1", d)["released"] == 1
    assert row(w, "claims", "claim_id", c["claim_id"])["status"] == "RELEASED"


# ---------------------------------------------------------------- notify helpers

def test_notify_item_shape_ttl_and_validation(w):
    before = int(time.time())
    item = notify.notify(w["notifications"], "v1", "URGENT", "Hello", claim_id="c1")
    assert item["read"] is False and item["claim_id"] == "c1" and "#" in item["sort_key"]
    assert 7 * 86400 - 5 <= item["ttl"] - before <= 7 * 86400 + 5
    with pytest.raises(ValueError):
        notify.notify(w["notifications"], "v1", "SPAM", "x")


def test_publish_alert_never_raises():
    sns = Mock()
    assert notify.publish_alert("Subject", "Body", topic_arn="arn:aws:sns:ap-south-1:1:t", client=sns) is True
    assert sns.publish.call_args.kwargs["Subject"] == "Subject"
    sns.publish.side_effect = RuntimeError("sns down")
    assert notify.publish_alert("Subject", "Body", topic_arn="arn:x", client=sns) is False
    assert notify.publish_alert("Subject", "Body", topic_arn="") is False  # no topic configured


# ---------------------------------------------------------------- GET /notifications

def note(w, user, text, moment, ttl_days=7):
    from datetime import datetime, timedelta, timezone
    when = datetime.fromisoformat(moment).replace(tzinfo=timezone.utc)
    return notify.notify(w["notifications"], user, "REROUTE", text, now=when + timedelta(days=0)) \
        if ttl_days == 7 else w["notifications"].put_item(Item={
            "user_id": user, "sort_key": f"{notify.timestamp(when)}#old", "type": "REROUTE", "message": text,
            "read": False, "ttl": int(time.time()) - 10})


def call(w, route, sub, body=None, since=None):
    ev = {"routeKey": route, "queryStringParameters": {"since": since} if since is not None else None,
          "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}}}
    if body is not None:
        ev["body"] = json.dumps(body)
    resp = notifications_app.handle(ev, w["users"], w["notifications"])
    return resp["statusCode"], json.loads(resp["body"])


def test_notifications_are_own_only_newest_first_and_filterable(w):
    note(w, "v1", "first", "2099-01-01T10:00:00"); note(w, "v1", "second", "2099-01-01T11:00:00")
    note(w, "v1", "third", "2099-01-01T12:00:00"); note(w, "v2", "not yours", "2099-01-01T12:30:00")
    status, body = call(w, "GET /notifications", "v1")
    assert status == 200 and [n["message"] for n in body["items"]] == ["third", "second", "first"]
    assert all(n["id"] == n["sort_key"] for n in body["items"])
    assert [n["message"] for n in call(w, "GET /notifications", "v1", since="2099-01-01T10:30:00+00:00")[1]["items"]] == ["third", "second"]
    assert [n["message"] for n in call(w, "GET /notifications", "v1", since="2099-01-01T12:00:00Z")[1]["items"]] == []
    assert [n["message"] for n in call(w, "GET /notifications", "v2")[1]["items"]] == ["not yours"]
    assert call(w, "GET /notifications", "c1")[1] == {"items": []}


def test_bad_since_is_rejected_and_expired_items_are_hidden(w):
    note(w, "v1", "fresh", "2099-01-01T10:00:00"); note(w, "v1", "expired", "2099-01-01T11:00:00", ttl_days=-1)
    assert call(w, "GET /notifications", "v1", since="yesterday")[0] == 400
    assert [n["message"] for n in call(w, "GET /notifications", "v1")[1]["items"]] == ["fresh"]


def test_mark_read_only_works_on_your_own_notifications(w):
    mine = note(w, "v1", "mine", "2099-01-01T10:00:00")
    assert call(w, "POST /notifications/read", "v2", {"id": mine["sort_key"]})[0] == 404
    assert w["notifications"].get_item(Key={"user_id": "v1", "sort_key": mine["sort_key"]})["Item"]["read"] is False
    assert call(w, "POST /notifications/read", "v1", {"id": mine["sort_key"]}) == (200, {"id": mine["sort_key"], "read": True})
    assert call(w, "GET /notifications", "v1")[1]["items"][0]["read"] is True
    assert call(w, "POST /notifications/read", "v1", {"id": "missing"})[0] == 404
    assert call(w, "POST /notifications/read", "v1", {})[0] == 400
