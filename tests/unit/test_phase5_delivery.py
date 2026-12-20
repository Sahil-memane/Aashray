import json
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from test_phase4_claims import (add_bundle, add_request, add_user, claim, claims_app,  # noqa: F401
                                claims_logic, tables, trio)

from aashray.http import ApiError


def call(t, route, sub, body=None, path_id=None, query=None, headers=None):
    ev = {"routeKey": route, "headers": headers or {},
          "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}}}
    if body is not None:
        ev["body"] = json.dumps(body)
    if path_id:
        ev["pathParameters"] = {"id": path_id}
    if query:
        ev["queryStringParameters"] = query
    resp = claims_app.handle(ev, t["users"], t["bundles"], t["requests"], t["claims"])
    return resp["statusCode"], json.loads(resp["body"])


@pytest.fixture
def world(tables):  # noqa: F811
    """One 10-blanket bundle, one shelter need of 10, and one user per role."""
    add_bundle(tables); add_request(tables)
    add_user(tables, "v1", "VOLUNTEER"); add_user(tables, "v2", "VOLUNTEER")
    add_user(tables, "s1", "SHELTER", shelter_id="sh1"); add_user(tables, "s2", "SHELTER", shelter_id="sh2")
    add_user(tables, "c1", "COORDINATOR")
    return tables


def make_claim(t, volunteer="v1", key="k1", bundle="b1", request="r1"):
    return claim(t, volunteer, key, bundle, request)[1]


def row(t, name, key, value):
    return t[name].get_item(Key={key: value})["Item"]


def conserved(t, request_id="r1"):
    r = row(t, "requests", "request_id", request_id)
    return int(r["quantity_committed"]) + int(r["quantity_delivered"]) + int(r["quantity_remaining"]) == int(r["quantity_needed"])


def test_pickup_moves_claim_and_bundle_together(world):
    c = make_claim(world)
    status, body = call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])
    assert status == 200 and body["status"] == "PICKED_UP" and "handoff_code" not in body
    assert row(world, "bundles", "bundle_id", "b1")["status"] == "PICKED_UP"
    assert call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])[0] == 409  # twice


def test_only_the_owning_volunteer_can_pick_up_or_deliver(world):
    c = make_claim(world)
    for sub in ("v2", "s1", "c1"):
        assert call(world, "POST /claims/{id}/pickup", sub, path_id=c["claim_id"])[0] == 403
    call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])
    for sub in ("v2", "s1", "c1"):
        assert call(world, "POST /claims/{id}/deliver", sub, {"handoff_code": c["handoff_code"]},
                    path_id=c["claim_id"])[0] == 403
    assert call(world, "POST /claims/{id}/pickup", "v1", path_id="missing")[0] == 404


def test_full_delivery_updates_claim_bundle_and_request(world):
    c = make_claim(world)
    call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])
    status, body = call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": c["handoff_code"]},
                        path_id=c["claim_id"])
    assert status == 200 and body["status"] == "DELIVERED" and "handoff_code" not in body
    assert row(world, "bundles", "bundle_id", "b1")["status"] == "DELIVERED"
    req = row(world, "requests", "request_id", "r1")
    assert (req["quantity_committed"], req["quantity_delivered"], req["status"]) == (0, 10, "FULFILLED")
    assert conserved(world)


def test_partial_delivery_keeps_request_open_until_need_is_met(world):
    add_bundle(world, "b2", 10); add_request(world, "r2", needed=20)
    first = make_claim(world, "v1", "ka", "b1", "r2")
    second = make_claim(world, "v2", "kb", "b2", "r2")
    for sub, c in (("v1", first), ("v2", second)):
        call(world, "POST /claims/{id}/pickup", sub, path_id=c["claim_id"])
    call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": first["handoff_code"]}, path_id=first["claim_id"])
    mid = row(world, "requests", "request_id", "r2")
    assert (mid["quantity_delivered"], mid["quantity_committed"], mid["status"]) == (10, 10, "OPEN")
    call(world, "POST /claims/{id}/deliver", "v2", {"handoff_code": second["handoff_code"]}, path_id=second["claim_id"])
    done = row(world, "requests", "request_id", "r2")
    assert (done["quantity_delivered"], done["quantity_committed"], done["status"]) == (20, 0, "FULFILLED")
    assert conserved(world, "r2")


def test_deliver_needs_pickup_first_and_a_four_digit_code(world):
    c = make_claim(world)
    assert call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": c["handoff_code"]},
                path_id=c["claim_id"])[0] == 409
    call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])
    for bad in ("12", "12345", "abcd", ""):
        assert call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": bad}, path_id=c["claim_id"])[0] == 400
    assert row(world, "claims", "claim_id", c["claim_id"])["failed_code_attempts"] == 0  # format errors are free


def test_wrong_codes_count_down_then_lock_even_for_the_right_code(world):
    c = make_claim(world)
    call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])
    wrong = "0000" if c["handoff_code"] != "0000" else "1111"
    results = [call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": wrong}, path_id=c["claim_id"])
               for _ in range(5)]
    assert [r[0] for r in results] == [422, 422, 422, 422, 423]
    assert results[0][1]["error"]["code"] == "WRONG_CODE" and "4 attempts left" in results[0][1]["error"]["message"]
    assert results[-1][1]["error"]["code"] == "CODE_LOCKED"
    status, body = call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": c["handoff_code"]},
                        path_id=c["claim_id"])
    assert (status, body["error"]["code"]) == (423, "CODE_LOCKED")
    assert row(world, "bundles", "bundle_id", "b1")["status"] == "PICKED_UP"


def test_release_before_pickup_frees_bundle_and_need(world):
    c = make_claim(world)
    status, body = call(world, "POST /claims/{id}/release", "v1", {"reason": "Vehicle problem"}, path_id=c["claim_id"])
    assert status == 200 and body["status"] == "RELEASED"
    bundle = row(world, "bundles", "bundle_id", "b1")
    assert bundle["status"] == "AVAILABLE" and "active_claim_id" not in bundle
    req = row(world, "requests", "request_id", "r1")
    assert (req["quantity_committed"], req["quantity_remaining"]) == (0, 10) and conserved(world)
    assert call(world, "POST /claims/{id}/release", "v1", path_id=c["claim_id"])[0] == 409  # already released
    assert claim(world, "v2", "k2")[0] == 201  # someone else can now claim it


def test_release_rules_for_other_users(world):
    c = make_claim(world)
    assert call(world, "POST /claims/{id}/release", "v2", path_id=c["claim_id"])[0] == 403
    assert call(world, "POST /claims/{id}/release", "s1", path_id=c["claim_id"])[0] == 403
    assert call(world, "POST /claims/{id}/release", "c1", path_id=c["claim_id"])[0] == 200  # coordinator may


def test_release_after_pickup_flags_then_coordinator_returns_it(world):
    c = make_claim(world)
    call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])
    assert call(world, "POST /claims/{id}/release", "c1", path_id=c["claim_id"])[0] == 409  # must be flagged first
    status, body = call(world, "POST /claims/{id}/release", "v1", {"reason": "Flat tyre"}, path_id=c["claim_id"])
    assert status == 200 and body["status"] == "NEEDS_ATTENTION" and body["reroute_reason"] == "Flat tyre"
    assert row(world, "bundles", "bundle_id", "b1")["status"] == "PICKED_UP"  # bundle not back yet
    assert call(world, "POST /claims/{id}/release", "v1", path_id=c["claim_id"])[0] == 409
    assert call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": c["handoff_code"]},
                path_id=c["claim_id"])[0] == 409
    status, body = call(world, "POST /claims/{id}/release", "c1", path_id=c["claim_id"])
    assert status == 200 and body["status"] == "RELEASED"
    assert row(world, "bundles", "bundle_id", "b1")["status"] == "AVAILABLE"
    req = row(world, "requests", "request_id", "r1")
    assert (req["quantity_committed"], req["quantity_remaining"]) == (0, 10) and conserved(world)


def test_delivered_claim_cannot_be_released(world):
    c = make_claim(world)
    call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])
    call(world, "POST /claims/{id}/deliver", "v1", {"handoff_code": c["handoff_code"]}, path_id=c["claim_id"])
    for sub in ("v1", "c1"):
        assert call(world, "POST /claims/{id}/release", sub, path_id=c["claim_id"])[0] == 409


def test_claim_list_is_filtered_by_role_and_code_visibility(world):
    mine = make_claim(world, "v1", "k1", "b1", "r1")
    add_bundle(world, "b2", 5); add_request(world, "r2", needed=5)
    world["requests"].update_item(Key={"request_id": "r2"}, UpdateExpression="SET shelter_id = :s",
                                  ExpressionAttributeValues={":s": "sh2"})
    other = make_claim(world, "v2", "k2", "b2", "r2")
    add_bundle(world, "b_demo", demo=True)
    world["claims"].put_item(Item={"claim_id": "demo1", "volunteer_id": "v1", "request_id": "r_demo", "status": "CLAIMED",
                                   "created_at": "2099-01-01", "is_demo": True, "handoff_code": "0000"})

    status, body = call(world, "GET /claims", "v1")
    assert status == 200 and [c["claim_id"] for c in body["items"]] == [mine["claim_id"]]
    assert all("handoff_code" not in c for c in body["items"])

    items = call(world, "GET /claims", "s1")[1]["items"]
    assert [c["claim_id"] for c in items] == [mine["claim_id"]] and items[0]["handoff_code"] == mine["handoff_code"]
    assert [c["claim_id"] for c in call(world, "GET /claims", "s2")[1]["items"]] == [other["claim_id"]]

    items = call(world, "GET /claims", "c1")[1]["items"]
    assert {c["claim_id"] for c in items} == {mine["claim_id"], other["claim_id"]}  # demo claim hidden
    assert all("handoff_code" in c for c in items)

    assert [c["claim_id"] for c in call(world, "GET /claims", "c1", query={"status": "RELEASED"})[1]["items"]] == []
    assert call(world, "GET /claims", "c1", query={"status": "BOGUS"})[0] == 400


def test_unlinked_shelter_account_cannot_list_claims(world):
    add_user(world, "s3", "SHELTER")
    assert call(world, "GET /claims", "s3")[0] == 403


def test_twenty_simultaneous_deliveries_succeed_once(world):
    c = make_claim(world)
    call(world, "POST /claims/{id}/pickup", "v1", path_id=c["claim_id"])

    def attempt(_):
        try:
            return claims_logic.deliver_claim(c["claim_id"], "v1", c["handoff_code"], tables=trio(world),
                                              backoff=0.001)["status"]
        except ApiError as error:
            return error.status

    with ThreadPoolExecutor(max_workers=20) as pool:
        results = list(pool.map(attempt, range(20)))
    assert results.count("DELIVERED") == 1 and set(results) <= {"DELIVERED", 409}
    req = row(world, "requests", "request_id", "r1")
    assert (req["quantity_delivered"], req["quantity_committed"]) == (10, 0)  # counted once


def test_claim_records_what_the_screens_need(world):
    c = make_claim(world)
    assert (c["item_type"], c["point_id"], c["shelter_id"], c["is_demo"]) == ("BLANKET", "pt1", "sh1", False)
    assert uuid.UUID(c["claim_id"])
