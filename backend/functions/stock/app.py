from boto3.dynamodb.conditions import Key

from aashray import inventory
from aashray.authz import allowed
from aashray.claims import _transact
from aashray.db import get_consistent, new_id, query_all, scan_all, table, to_decimal, utc_now
from aashray.http import ApiError, dispatch, parse_body, query_param
from aashray.models import BUNDLE_STATUSES, CreateBundleBody, CreatePlaceBody


def handle(event, users, points, bundles, inv_tables=None):
    def list_points(_request, _caller):
        items = [p for p in scan_all(points) if p.get("active", True)]
        items.sort(key=lambda p: p.get("name", "").lower())
        return {"items": items}

    def create_point(request, caller):
        if not allowed(caller, "createCollectionPoint", "CollectionPoint", "new"):
            raise ApiError(403, "FORBIDDEN", "Coordinator access required.")
        body = parse_body(request, CreatePlaceBody)
        item = {
            "point_id": new_id("pt"),
            "name": body.name,
            "address": body.address,
            "city": body.city,
            "lat": to_decimal(body.lat),
            "lng": to_decimal(body.lng),
            "active": True,
        }
        points.put_item(Item=item)
        return 201, item

    def list_bundles(request, _caller):
        status = query_param(request, "status", "AVAILABLE")
        if status not in BUNDLE_STATUSES:
            raise ApiError(400, "VALIDATION_ERROR", f"Invalid bundle status: {status}")
        items = query_all(
            bundles,
            IndexName="status-point-index",
            KeyConditionExpression=Key("status").eq(status),
        )
        items = [b for b in items if not b.get("is_demo")]
        items.sort(key=lambda b: b.get("created_at", ""), reverse=True)
        return {"items": items}

    def create_bundle(request, caller):
        if not allowed(caller, "createBundle", "Bundle", "new"):
            raise ApiError(403, "FORBIDDEN", "Coordinator access required.")
        body = parse_body(request, CreateBundleBody)
        point = get_consistent(points, point_id=body.point_id)
        if not point:
            raise ApiError(404, "NOT_FOUND", "Collection point not found.")
        item = {
            "bundle_id": new_id("b"),
            "point_id": body.point_id,
            "item_type": body.item_type,
            "quantity": body.quantity,
            "status": "AVAILABLE",
            "is_demo": False,
            "version": 1,
            "created_at": utc_now(),
        }
        inv_name, events_name = inventory.table_names(inv_tables)
        if inv_name and events_name:
            tx = [
                {
                    "Put": {
                        "TableName": bundles.name,
                        "Item": item,
                        "ConditionExpression": "attribute_not_exists(bundle_id)",
                    }
                }
            ]
            inventory.append_ops(
                tx,
                point_id=body.point_id,
                item_type=body.item_type,
                qty=body.quantity,
                src=None,
                dst="available",
                event_type="RECEIVED",
                actor=caller["user_id"],
                bundle_id=item["bundle_id"],
                inv_tables=(inv_name, events_name),
            )
            if _transact(tx):
                raise ApiError(409, "BUNDLE_EXISTS", "Could not record bundle; try again.")
        else:
            bundles.put_item(Item=item)
        return 201, item

    return dispatch(event, users, {
        "GET /collection-points": list_points,
        "POST /collection-points": create_point,
        "GET /bundles": list_bundles,
        "POST /bundles": create_bundle,
    })


def handler(event, context):
    return handle(
        event,
        table("USERS_TABLE"),
        table("COLLECTION_POINTS_TABLE"),
        table("BUNDLES_TABLE"),
    )
