from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from aashray.authz import allowed
from aashray.db import get_consistent, new_id, query_all, table, utc_now
from aashray.http import ApiError, dispatch, parse_body, query_param
from aashray.models import REQUEST_STATUSES, CreateRequestBody, UpdateRequestBody


def handle(event, users, shelters, requests):
    def list_requests(request, caller):
        status = query_param(request, "status", "OPEN")
        if status and status not in REQUEST_STATUSES:
            raise ApiError(400, "VALIDATION_ERROR", f"Invalid request status: {status}")

        if caller["role"] == "SHELTER":
            shelter_id = caller.get("shelter_id")
            if not shelter_id:
                raise ApiError(403, "FORBIDDEN", "Shelter account is not linked to a shelter.")
            items = query_all(
                requests,
                IndexName="shelter-created-index",
                KeyConditionExpression=Key("shelter_id").eq(shelter_id),
                ScanIndexForward=False,
            )
            items = [r for r in items if not r.get("is_demo") and (not status or r.get("status") == status)]
        else:
            items = query_all(
                requests,
                IndexName="status-created-index",
                KeyConditionExpression=Key("status").eq(status or "OPEN"),
                ScanIndexForward=False,
            )
            items = [r for r in items if not r.get("is_demo")]
        return {"items": items}

    def create_request(request, caller):
        body = parse_body(request, CreateRequestBody)
        if not allowed(caller, "createRequest", "Request", "new", {"shelter_id": body.shelter_id}):
            raise ApiError(403, "FORBIDDEN", "You cannot create requests for this shelter.")
        if not get_consistent(shelters, shelter_id=body.shelter_id):
            raise ApiError(404, "NOT_FOUND", "Shelter not found.")
        item = {
            "request_id": new_id("r"),
            "shelter_id": body.shelter_id,
            "item_type": body.item_type,
            "quantity_needed": body.quantity_needed,
            "quantity_committed": 0,
            "quantity_delivered": 0,
            "quantity_remaining": body.quantity_needed,
            "status": "OPEN",
            "is_demo": False,
            "version": 1,
            "created_at": utc_now(),
        }
        if body.note:
            item["note"] = body.note
        requests.put_item(Item=item)
        return 201, item

    def update_request(request, caller):
        request_id = (request.get("pathParameters") or {}).get("id")
        if not request_id:
            raise ApiError(400, "VALIDATION_ERROR", "Missing request ID.")
        existing = get_consistent(requests, request_id=request_id)
        if not existing:
            raise ApiError(404, "NOT_FOUND", "Request not found.")
        if not allowed(
            caller, "updateRequest", "Request", request_id, {"shelter_id": existing["shelter_id"]}
        ):
            raise ApiError(403, "FORBIDDEN", "You cannot update another shelter's request.")

        body = parse_body(request, UpdateRequestBody)
        committed = int(existing["quantity_committed"])
        delivered = int(existing["quantity_delivered"])
        remaining = body.quantity_needed - committed - delivered

        if body.quantity_needed == 0 and committed == 0 and delivered == 0:
            new_status = "CANCELLED"
        elif body.quantity_needed > 0 and committed == 0 and delivered >= body.quantity_needed:
            new_status = "FULFILLED"
        else:
            new_status = "OPEN"

        expr = "SET quantity_needed = :n, quantity_remaining = :rem, #s = :st"
        values = {
            ":n": body.quantity_needed,
            ":rem": remaining,
            ":st": new_status,
            ":v": body.version,
            ":one": 1,
        }
        if body.note is not None:
            expr += ", note = :note"
            values[":note"] = body.note
        expr += " ADD version :one"

        try:
            updated = requests.update_item(
                Key={"request_id": request_id},
                UpdateExpression=expr,
                ConditionExpression="version = :v",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )["Attributes"]
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                raise ApiError(
                    409, "VERSION_CONFLICT", "Request changed elsewhere. Reload and try again."
                ) from error
            raise

        return {**updated, "reroute_triggered": remaining < 0}

    return dispatch(event, users, {
        "GET /requests": list_requests,
        "POST /requests": create_request,
        "PATCH /requests/{id}": update_request,
    })


def handler(event, context):
    return handle(
        event,
        table("USERS_TABLE"),
        table("SHELTERS_TABLE"),
        table("REQUESTS_TABLE"),
    )
