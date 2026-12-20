"""Station inventory count moves and StockEvents ledger (Phase 8).

Each collection point and item type tracks four non-negative counts:
    available -> reserved -> in_transit -> delivered

Every move executes inside the existing DynamoDB transaction and appends a ledger record.
Demo records (is_demo=True) never affect real station counts.
"""

import os
import uuid

from aashray import db

COUNT_FIELDS = ("available", "reserved", "in_transit", "delivered")


def table_names(inv_tables=None):
    """Resolve (inventory_table_name, stock_events_table_name), or (None, None) if unconfigured."""
    if inv_tables is not None:
        inv, events = inv_tables
        return (inv.name if hasattr(inv, "name") else inv, events.name if hasattr(events, "name") else events)
    inv_name = os.environ.get("INVENTORY_TABLE")
    events_name = os.environ.get("STOCK_EVENTS_TABLE")
    if inv_name and events_name:
        return inv_name, events_name
    return None, None


def move(table_name: str, point_id: str, item_type: str, qty: int, src: str | None, dst: str) -> dict:
    """Build an atomic DynamoDB Update transaction item moving `qty` from `src` to `dst`."""
    update = {
        "TableName": table_name,
        "Key": {"point_id": point_id, "item_type": item_type},
        "ExpressionAttributeNames": {"#to": dst},
        "ExpressionAttributeValues": {":q": int(qty)},
    }
    if src is None:
        update["UpdateExpression"] = "ADD #to :q"
    else:
        update["UpdateExpression"] = "SET #from = #from - :q ADD #to :q"
        update["ConditionExpression"] = "#from >= :q"
        update["ExpressionAttributeNames"]["#from"] = src
    return {"Update": update}


def event_put(
    table_name: str,
    point_id: str,
    item_type: str,
    event_type: str,
    qty: int,
    actor: str,
    *,
    bundle_id: str | None = None,
    claim_id: str | None = None,
    event_id: str | None = None,
) -> dict:
    """Build a Put transaction item for StockEvents."""
    now = db.utc_now()
    suffix = event_id or uuid.uuid4().hex[:10]
    item = {
        "station": f"{point_id}#{item_type}",
        "sort_key": f"{now}#{suffix}",
        "point_id": point_id,
        "item_type": item_type,
        "type": event_type,
        "quantity": int(qty),
        "actor": actor,
        "created_at": now,
    }
    if bundle_id:
        item["bundle_id"] = bundle_id
    if claim_id:
        item["claim_id"] = claim_id
    return {"Put": {"TableName": table_name, "Item": item}}


def append_ops(
    items: list,
    *,
    point_id: str,
    item_type: str,
    qty: int,
    src: str | None,
    dst: str,
    event_type: str,
    actor: str,
    bundle_id: str | None = None,
    claim_id: str | None = None,
    is_demo: bool = False,
    inv_tables=None,
) -> list:
    """Append inventory move and StockEvent put to `items` unless demo or unconfigured."""
    if is_demo:
        return items
    inv_name, events_name = table_names(inv_tables)
    if not inv_name or not events_name:
        return items
    items.append(move(inv_name, point_id, item_type, qty, src, dst))
    items.append(
        event_put(
            events_name,
            point_id,
            item_type,
            event_type,
            qty,
            actor,
            bundle_id=bundle_id,
            claim_id=claim_id,
        )
    )
    return items
