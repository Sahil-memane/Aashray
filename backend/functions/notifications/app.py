import time
from datetime import datetime, timezone

from boto3.dynamodb.conditions import Key

from aashray.db import table
from aashray.http import ApiError, dispatch, parse_body, query_param
from aashray.models import MarkReadBody
from aashray.notify import timestamp

LIMIT = 50


def parse_since(raw):
    if raw is None or raw == "":
        return None
    try:
        moment = datetime.fromisoformat(raw)
    except ValueError:
        raise ApiError(400, "VALIDATION_ERROR", "since must be an ISO 8601 timestamp.") from None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return timestamp(moment)


def handle(event, users, notifications):
    def list_notifications(request, caller):
        since = parse_since(query_param(request, "since"))
        condition = Key("user_id").eq(caller["user_id"])  # own notifications only, by construction
        if since:
            # Sort keys are "<timestamp>#<id>". "~" sorts after every hex id, so this is strictly
            # after `since` and the notification stamped exactly `since` is not returned again.
            condition &= Key("sort_key").gt(f"{since}#~")
        found = notifications.query(KeyConditionExpression=condition, ScanIndexForward=False, Limit=LIMIT)
        now = int(time.time())
        # DynamoDB deletes expired items lazily, so hide them here too.
        items = [{**n, "id": n["sort_key"]} for n in found.get("Items", []) if int(n.get("ttl", now + 1)) > now]
        return {"items": items}

    def mark_read(request, caller):
        body = parse_body(request, MarkReadBody)
        try:
            notifications.update_item(
                Key={"user_id": caller["user_id"], "sort_key": body.id}, UpdateExpression="SET #r = :yes",
                ConditionExpression="attribute_exists(user_id)",
                ExpressionAttributeNames={"#r": "read"}, ExpressionAttributeValues={":yes": True})
        except notifications.meta.client.exceptions.ConditionalCheckFailedException:
            raise ApiError(404, "NOT_FOUND", "Notification not found.") from None
        return {"id": body.id, "read": True}

    return dispatch(event, users, {"GET /notifications": list_notifications,
                                   "POST /notifications/read": mark_read})


def handler(event, context):
    return handle(event, table("USERS_TABLE"), table("NOTIFICATIONS_TABLE"))
