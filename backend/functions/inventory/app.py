from boto3.dynamodb.conditions import Key

from aashray.authz import allowed
from aashray.db import get_consistent, query_all, scan_all, table
from aashray.http import ApiError, dispatch, query_param
from aashray.inventory import COUNT_FIELDS

ITEM_TYPES = ("BLANKET", "JACKET_ADULT", "JACKET_CHILD", "SWEATER")
EVENT_LIMIT = 50


def normalize_row(row: dict) -> dict:
    counts = {field: int(row.get(field, 0)) for field in COUNT_FIELDS}
    return {
        "point_id": row["point_id"],
        "item_type": row["item_type"],
        **counts,
        "total": sum(counts.values()),
    }


def handle(event, users, points, inventory_tbl, stock_events_tbl):
    def get_inventory(request, caller):
        point_id = query_param(request, "point_id")
        if point_id == "":
            point_id = None
        if not allowed(caller, "viewInventory", "Inventory", point_id or "all"):
            raise ApiError(403, "FORBIDDEN", "Not allowed to view inventory.")

        if point_id:
            if not get_consistent(points, point_id=point_id):
                raise ApiError(404, "NOT_FOUND", "Collection point not found.")
            raw_rows = query_all(
                inventory_tbl,
                KeyConditionExpression=Key("point_id").eq(point_id),
            )
        else:
            raw_rows = scan_all(inventory_tbl)

        items = [normalize_row(r) for r in raw_rows]
        items.sort(key=lambda r: (r["point_id"], r["item_type"]))

        events = []
        if caller["role"] == "COORDINATOR":
            if point_id:
                for item_type in ITEM_TYPES:
                    found = stock_events_tbl.query(
                        KeyConditionExpression=Key("station").eq(f"{point_id}#{item_type}"),
                        ScanIndexForward=False,
                        Limit=25,
                    )
                    events.extend(found.get("Items", []))
            else:
                events = scan_all(stock_events_tbl)
            events.sort(key=lambda e: e.get("sort_key", ""), reverse=True)
            events = events[:EVENT_LIMIT]

        return {"items": items, "events": events}

    return dispatch(event, users, {"GET /inventory": get_inventory})


def handler(event, context):
    return handle(
        event,
        table("USERS_TABLE"),
        table("COLLECTION_POINTS_TABLE"),
        table("INVENTORY_TABLE"),
        table("STOCK_EVENTS_TABLE"),
    )
