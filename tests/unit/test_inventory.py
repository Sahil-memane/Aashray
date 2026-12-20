import importlib.util
import json
import sys
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock

from boto3.dynamodb.conditions import Key

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend/layers/common"))

from aashray import claims as claims_mod
from aashray import inventory as inv_mod


def load_module(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


inventory_app = load_module("inventory_app", "backend/functions/inventory/app.py")
stock_app = load_module("stock_app", "backend/functions/stock/app.py")


class FakeInventoryDB:
    """In-memory transactional simulator implementing the subset of DynamoDB used by P4-P8."""

    def __init__(self):
        self.tables = {
            "bundles": {},
            "requests": {},
            "claims": {},
            "inventory": {},
            "events": [],
        }

    def table_mock(self, name, key_name):
        tbl = Mock()
        tbl.name = name
        tbl.meta = Mock()
        tbl.meta.client = self
        store = self.tables[name]

        def get_item(Key, ConsistentRead=False):
            k = Key[key_name]
            return {"Item": dict(store[k])} if k in store else {}

        tbl.get_item.side_effect = get_item
        return tbl

    class exceptions:
        class TransactionCanceledException(Exception):
            pass

    def _apply_update(self, u):
        tname = u["TableName"]
        vals = u["ExpressionAttributeValues"]
        if tname == "inventory":
            key = (u["Key"]["point_id"], u["Key"]["item_type"])
            row = self.tables["inventory"].setdefault(
                key, {"point_id": key[0], "item_type": key[1], "available": 0, "reserved": 0, "in_transit": 0, "delivered": 0}
            )
            names = u["ExpressionAttributeNames"]
            qty = int(vals[":q"])
            if "#from" in names:
                src = names["#from"]
                if row[src] < qty:
                    raise AssertionError(f"Insufficient {src}: {row[src]} < {qty}")
                row[src] -= qty
            dst = names["#to"]
            row[dst] += qty
            return
        if tname == "bundles":
            b = self.tables["bundles"][u["Key"]["bundle_id"]]
            if ":avail" in vals:
                b["status"] = "AVAILABLE"
                b.pop("active_claim_id", None)
            elif ":done" in vals:
                b["status"] = "DELIVERED"
            elif ":picked" in vals:
                b["status"] = "PICKED_UP"
            elif ":claimed" in vals:
                b["status"] = "CLAIMED"
                b["active_claim_id"] = vals[":c"]
            b["version"] += 1
            return
        if tname == "claims":
            c = self.tables["claims"][u["Key"]["claim_id"]]
            if ":picked" in vals:
                c["status"] = "PICKED_UP"
            elif ":done" in vals:
                c["status"] = "DELIVERED"
            elif ":released" in vals:
                c["status"] = "RELEASED"
            c["version"] += 1
            return
        if tname == "requests":
            r = self.tables["requests"][u["Key"]["request_id"]]
            if ":open" in vals:
                r["quantity_remaining"] -= int(vals[":q"])
                r["quantity_committed"] += int(vals[":q"])
            elif ":d" in vals:
                r["quantity_committed"] -= int(vals[":q"])
                r["quantity_delivered"] = int(vals[":d"])
                r["status"] = vals[":st"]
            else:
                r["quantity_remaining"] += int(vals[":q"])
                r["quantity_committed"] -= int(vals[":q"])
            r["version"] += 1

    def transact_write_items(self, TransactItems):
        for op in TransactItems:
            if "Put" in op:
                p = op["Put"]
                if p["TableName"] == "claims":
                    self.tables["claims"][p["Item"]["claim_id"]] = dict(p["Item"])
                elif p["TableName"] == "bundles":
                    self.tables["bundles"][p["Item"]["bundle_id"]] = dict(p["Item"])
                elif p["TableName"] == "events":
                    self.tables["events"].append(dict(p["Item"]))
            elif "Update" in op:
                self._apply_update(op["Update"])


def test_inventory_move_and_event_builders():
    mv_add = inv_mod.move("Inv", "pt_01", "BLANKET", 30, None, "available")["Update"]
    assert mv_add["UpdateExpression"] == "ADD #to :q"
    assert "ConditionExpression" not in mv_add

    mv_sub = inv_mod.move("Inv", "pt_01", "BLANKET", 10, "available", "reserved")["Update"]
    assert mv_sub["ConditionExpression"] == "#from >= :q"
    assert mv_sub["ExpressionAttributeNames"] == {"#from": "available", "#to": "reserved"}

    items = []
    inv_mod.append_ops(
        items,
        point_id="pt_01",
        item_type="BLANKET",
        qty=5,
        src="available",
        dst="reserved",
        event_type="CLAIMED",
        actor="v1",
        is_demo=True,
        inv_tables=("Inv", "Events"),
    )
    assert items == []


def test_station_counts_invariant_across_full_lifecycle(monkeypatch):
    sim = FakeInventoryDB()
    bundles = sim.table_mock("bundles", "bundle_id")
    requests = sim.table_mock("requests", "request_id")
    claims = sim.table_mock("claims", "claim_id")
    inv = Mock()
    inv.name = "inventory"
    events = Mock()
    events.name = "events"

    monkeypatch.setattr(claims_mod.db, "get_ddb", lambda: Mock(meta=Mock(client=sim)))

    sim.tables["requests"]["r_01"] = {
        "request_id": "r_01",
        "shelter_id": "sh_01",
        "item_type": "BLANKET",
        "quantity_needed": 30,
        "quantity_committed": 0,
        "quantity_delivered": 0,
        "quantity_remaining": 30,
        "status": "OPEN",
        "version": 1,
    }
    users = Mock()
    users.get_item.return_value = {"Item": {"user_id": "coord", "role": "COORDINATOR"}}
    points = Mock()
    points.get_item.return_value = {"Item": {"point_id": "pt_01"}}

    # Receive two bundles: 20 + 10 = 30
    b1 = json.loads(
        stock_app.handle(
            {
                "routeKey": "POST /bundles",
                "requestContext": {"authorizer": {"jwt": {"claims": {"sub": "coord", "token_use": "access"}}}},
                "body": json.dumps({"point_id": "pt_01", "item_type": "BLANKET", "quantity": 20}),
            },
            users,
            points,
            bundles,
            inv_tables=(inv, events),
        )["body"]
    )
    b2 = json.loads(
        stock_app.handle(
            {
                "routeKey": "POST /bundles",
                "requestContext": {"authorizer": {"jwt": {"claims": {"sub": "coord", "token_use": "access"}}}},
                "body": json.dumps({"point_id": "pt_01", "item_type": "BLANKET", "quantity": 10}),
            },
            users,
            points,
            bundles,
            inv_tables=(inv, events),
        )["body"]
    )

    row = sim.tables["inventory"][("pt_01", "BLANKET")]
    assert (row["available"], row["reserved"], row["in_transit"], row["delivered"]) == (30, 0, 0, 0)

    # Claim b2 (10) -> Pickup -> Deliver
    _, c2 = claims_mod.create_claim(
        "v1", "k2", b2["bundle_id"], "r_01", tables=(bundles, requests, claims), inv_tables=(inv, events)
    )
    assert (row["available"], row["reserved"], row["in_transit"], row["delivered"]) == (20, 10, 0, 0)

    claims_mod.pickup_claim(c2["claim_id"], "v1", tables=(bundles, requests, claims), inv_tables=(inv, events))
    assert (row["available"], row["reserved"], row["in_transit"], row["delivered"]) == (20, 0, 10, 0)

    claims_mod.deliver_claim(
        c2["claim_id"], "v1", c2["handoff_code"], tables=(bundles, requests, claims), inv_tables=(inv, events)
    )
    assert (row["available"], row["reserved"], row["in_transit"], row["delivered"]) == (20, 0, 0, 10)

    # Claim b1 (20) -> Release before pickup -> back to available
    _, c1 = claims_mod.create_claim(
        "v2", "k1", b1["bundle_id"], "r_01", tables=(bundles, requests, claims), inv_tables=(inv, events)
    )
    assert (row["available"], row["reserved"], row["in_transit"], row["delivered"]) == (0, 20, 0, 10)

    claims_mod.release_claim(
        c1["claim_id"], {"user_id": "v2", "role": "VOLUNTEER"}, "flat tire",
        tables=(bundles, requests, claims), inv_tables=(inv, events)
    )
    assert (row["available"], row["reserved"], row["in_transit"], row["delivered"]) == (20, 0, 0, 10)

    # Sum invariant holds at every point, and StockEvents logged each transition
    assert row["available"] + row["reserved"] + row["in_transit"] + row["delivered"] == 30
    assert [e["type"] for e in sim.tables["events"]] == [
        "RECEIVED", "RECEIVED", "CLAIMED", "PICKED_UP", "DELIVERED", "CLAIMED", "RELEASED"
    ]


def test_get_inventory_filters_history_for_non_coordinator():
    users = Mock()
    points = Mock()
    points.get_item.return_value = {"Item": {"point_id": "pt_01"}}
    inv_tbl = Mock()
    inv_tbl.query.return_value = {
        "Items": [
            {
                "point_id": "pt_01",
                "item_type": "BLANKET",
                "available": Decimal("20"),
                "reserved": Decimal("0"),
                "in_transit": Decimal("0"),
                "delivered": Decimal("10"),
            }
        ]
    }
    events_tbl = Mock()
    events_tbl.query.return_value = {"Items": [{"sort_key": "2026-12-20T12:00:00Z#abc", "type": "RECEIVED"}]}

    # Volunteer sees counts, but not ledger events
    users.get_item.return_value = {"Item": {"user_id": "v1", "role": "VOLUNTEER"}}
    ev = {
        "routeKey": "GET /inventory",
        "requestContext": {"authorizer": {"jwt": {"claims": {"sub": "v1", "token_use": "access"}}}},
        "queryStringParameters": {"point_id": "pt_01"},
    }
    vol_resp = json.loads(inventory_app.handle(ev, users, points, inv_tbl, events_tbl)["body"])
    assert vol_resp["items"][0]["total"] == 30
    assert vol_resp["events"] == []

    # Coordinator sees ledger events too
    users.get_item.return_value = {"Item": {"user_id": "c1", "role": "COORDINATOR"}}
    coord_resp = json.loads(inventory_app.handle(ev, users, points, inv_tbl, events_tbl)["body"])
    assert len(coord_resp["events"]) >= 1

    # Missing point returns 404
    points.get_item.return_value = {}
    missing = inventory_app.handle(ev, users, points, inv_tbl, events_tbl)
    assert missing["statusCode"] == 404


def test_coordinator_return_moves_in_transit_to_available(monkeypatch):
    sim = FakeInventoryDB()
    bundles = sim.table_mock("bundles", "bundle_id")
    requests = sim.table_mock("requests", "request_id")
    claims = sim.table_mock("claims", "claim_id")
    inv = Mock()
    inv.name = "inventory"
    events = Mock()
    events.name = "events"

    monkeypatch.setattr(claims_mod.db, "get_ddb", lambda: Mock(meta=Mock(client=sim)))

    sim.tables["bundles"]["b_ret"] = {
        "bundle_id": "b_ret",
        "point_id": "pt_01",
        "item_type": "SWEATER",
        "quantity": 8,
        "status": "PICKED_UP",
        "active_claim_id": "c_ret",
        "is_demo": False,
        "version": 3,
    }
    sim.tables["requests"]["r_ret"] = {
        "request_id": "r_ret",
        "shelter_id": "sh_01",
        "item_type": "SWEATER",
        "quantity_needed": 8,
        "quantity_committed": 8,
        "quantity_delivered": 0,
        "quantity_remaining": 0,
        "status": "OPEN",
        "version": 2,
    }
    sim.tables["claims"]["c_ret"] = {
        "claim_id": "c_ret",
        "bundle_id": "b_ret",
        "request_id": "r_ret",
        "volunteer_id": "v1",
        "point_id": "pt_01",
        "shelter_id": "sh_01",
        "item_type": "SWEATER",
        "quantity": 8,
        "status": "NEEDS_ATTENTION",
        "is_demo": False,
        "version": 4,
    }
    sim.tables["inventory"][("pt_01", "SWEATER")] = {
        "point_id": "pt_01",
        "item_type": "SWEATER",
        "available": 0,
        "reserved": 0,
        "in_transit": 8,
        "delivered": 0,
    }

    claims_mod.release_claim(
        "c_ret",
        {"user_id": "coord", "role": "COORDINATOR"},
        "Returned to station",
        tables=(bundles, requests, claims),
        inv_tables=(inv, events),
    )
    row = sim.tables["inventory"][("pt_01", "SWEATER")]
    assert (row["available"], row["reserved"], row["in_transit"], row["delivered"]) == (8, 0, 0, 0)
    assert sim.tables["events"][-1]["type"] == "RETURNED"
