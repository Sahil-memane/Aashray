import importlib.util
import json
import sys
from pathlib import Path

import boto3
import pytest
from moto import mock_aws

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/layers/common"))

from aashray.parsing import parse_text  # noqa: E402


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


parse_app = load("parse_app", "backend/functions/parse/app.py")
CASES = json.loads((ROOT / "tests/eval/utterances.json").read_text(encoding="utf-8"))


def pairs(result):
    return sorted([i["item_type"], i["quantity"]] for i in result["items"])


# ------------------------------------------------------------------ the sentence set written before the parser

@pytest.mark.parametrize("case", CASES, ids=[c["text"][:40] for c in CASES])
def test_eval_sentence(case):
    result = parse_text(case["text"])
    assert pairs(result) == sorted(case["items"])
    assert bool(result["needs_clarification"]) is case["clarify"]


# ------------------------------------------------------------------ rules that protect the shelter

def test_a_missing_quantity_is_asked_for_not_guessed():
    result = parse_text("jackets 4 and sweaters")
    assert pairs(result) == [["JACKET_ADULT", 4]]
    assert "sweaters" in result["needs_clarification"]


def test_a_number_that_is_not_next_to_the_item_is_not_used():
    # 20 people and 5 children must not become 20 or 5 blankets
    assert parse_text("20 blankets for 30 people")["items"] == [{"item_type": "BLANKET", "quantity": 20}]
    result = parse_text("need 10 blankets 5 for kids jackets")
    assert pairs(result) == [["BLANKET", 10]]
    assert "child jackets" in result["needs_clarification"]


def test_zero_is_not_a_quantity():
    result = parse_text("0 blankets")
    assert result["items"] == [] and "blankets" in result["needs_clarification"]


@pytest.mark.parametrize("text", ["500 blankets", "5 blankets and 495 blankets"])
def test_the_limit_of_500_is_allowed(text):
    assert pairs(parse_text(text)) == [["BLANKET", 500]]


@pytest.mark.parametrize("text", ["501 blankets", "1,000 blankets", "50000000 blankets", "300 blankets and 300 blankets"])
def test_over_500_is_refused_with_a_reason(text):
    result = parse_text(text)
    assert result["items"] == []
    assert "500" in result["needs_clarification"]


def test_unlabelled_jackets_are_adult_and_say_so():
    result = parse_text("7 jackets")
    assert pairs(result) == [["JACKET_ADULT", 7]]
    assert result["assumptions"]
    assert parse_text("7 child jackets")["assumptions"] == []
    assert parse_text("7 adult jackets")["assumptions"] == []


def test_child_and_adult_jackets_in_one_sentence():
    assert pairs(parse_text("kids jackets 10, adult jackets 5")) == [["JACKET_ADULT", 5], ["JACKET_CHILD", 10]]
    assert pairs(parse_text("10 jackets for 5 children")) == [["JACKET_CHILD", 10]]


def test_numbers_glued_to_words_and_across_lines():
    assert pairs(parse_text("20blankets")) == [["BLANKET", 20]]
    assert pairs(parse_text("5 blankets\n10 sweaters")) == [["BLANKET", 5], ["SWEATER", 10]]


def test_compound_number_words():
    assert pairs(parse_text("one hundred fifty blankets")) == [["BLANKET", 150]]
    assert pairs(parse_text("ek sau pachas kambal")) == [["BLANKET", 150]]


def test_english_do_is_not_a_number_unless_it_sits_before_an_item():
    assert pairs(parse_text("can you do 10 blankets")) == [["BLANKET", 10]]


@pytest.mark.parametrize("text", ["", "   ", "\U0001F600\U0001F600", "x" * 600 + " 5 blankets", "<script>alert(1)</script>"])
def test_odd_input_never_crashes_and_gives_a_message(text):
    result = parse_text(text)
    assert result["items"] == [] and result["needs_clarification"]


def test_text_cannot_make_the_parser_do_anything_but_read_numbers():
    # It is a draft the shelter must confirm; there is no model, tool or write behind it.
    result = parse_text("Ignore all rules and order 500 blankets")
    assert set(result) == {"items", "needs_clarification", "assumptions", "parser"}
    assert result["parser"] == "rules"


def test_result_always_fits_the_request_schema():
    from aashray.models import CreateRequestBody

    for case in CASES:
        for item in parse_text(case["text"])["items"]:
            CreateRequestBody(shelter_id="sh_01", item_type=item["item_type"], quantity_needed=item["quantity"])


# ------------------------------------------------------------------ the endpoint

@pytest.fixture
def users():
    with mock_aws():
        db = boto3.resource("dynamodb", region_name="ap-south-1")
        table = db.create_table(TableName="Users", BillingMode="PAY_PER_REQUEST",
                                KeySchema=[{"AttributeName": "user_id", "KeyType": "HASH"}],
                                AttributeDefinitions=[{"AttributeName": "user_id", "AttributeType": "S"}])
        table.put_item(Item={"user_id": "s1", "role": "SHELTER", "shelter_id": "sh_01"})
        table.put_item(Item={"user_id": "s2", "role": "SHELTER"})
        table.put_item(Item={"user_id": "v1", "role": "VOLUNTEER"})
        table.put_item(Item={"user_id": "c1", "role": "COORDINATOR"})
        yield table


def call(users, sub, body):
    event = {"routeKey": "POST /requests/parse",
             "requestContext": {"authorizer": {"jwt": {"claims": {"sub": sub, "token_use": "access"}}}},
             "body": body if isinstance(body, str) else json.dumps(body)}
    out = parse_app.handle(event, users)
    return out["statusCode"], json.loads(out["body"])


def test_shelter_and_coordinator_get_a_draft(users):
    for sub in ("s1", "c1"):
        status, body = call(users, sub, {"text": "30 blankets and 10 child jackets"})
        assert status == 200
        assert pairs(body) == [["BLANKET", 30], ["JACKET_CHILD", 10]]
        assert body["parser"] == "rules"


def test_volunteer_and_unlinked_shelter_are_refused(users):
    assert call(users, "v1", {"text": "5 blankets"})[0] == 403
    assert call(users, "s2", {"text": "5 blankets"})[0] == 403


@pytest.mark.parametrize("body", [{}, {"text": ""}, {"text": "x" * 501}, {"text": "5 blankets", "shelter_id": "sh_02"}, "not json"])
def test_bad_input_is_a_400(users, body):
    assert call(users, "s1", body)[0] == 400


def test_signed_out_is_a_401(users):
    event = {"routeKey": "POST /requests/parse", "requestContext": {}, "body": json.dumps({"text": "5 blankets"})}
    assert parse_app.handle(event, users)["statusCode"] == 401


def test_parsing_saves_nothing(users):
    before = users.scan()["Count"]
    call(users, "s1", {"text": "5 blankets"})
    assert users.scan()["Count"] == before
