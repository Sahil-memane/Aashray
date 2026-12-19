import json
import os

import boto3
from botocore.exceptions import ClientError

from aashray.authz import allowed
from aashray.http import ApiError, dispatch


def handler(event, context):
    db = boto3.resource("dynamodb")
    users = db.Table(os.environ["USERS_TABLE"])

    def update_role(request, caller):
        target = request["pathParameters"]["id"]
        if not allowed(caller, "updateRole", "User", target):
            raise ApiError(403, "FORBIDDEN", "Coordinator access required.")
        try:
            data = json.loads(request.get("body") or "")
        except ValueError:
            data = None
        if not isinstance(data, dict) or data.keys() - {"role", "shelter_id"}:
            raise ApiError(400, "VALIDATION_ERROR", "Supply a role and optional shelter_id.")
        role = data.get("role")
        if role not in ("COORDINATOR", "SHELTER", "VOLUNTEER"):
            raise ApiError(400, "VALIDATION_ERROR", "Unknown role.")
        values = {":role": role}
        expression = "SET #role = :role REMOVE shelter_id"
        if role == "SHELTER":
            shelter = data.get("shelter_id")
            if not isinstance(shelter, str) or not shelter.strip():
                raise ApiError(400, "VALIDATION_ERROR", "A shelter ID is required.")
            shelters = db.Table(os.environ["SHELTERS_TABLE"])
            if not shelters.get_item(Key={"shelter_id": shelter}, ConsistentRead=True).get("Item"):
                raise ApiError(404, "NOT_FOUND", "Shelter not found.")
            values[":shelter"] = shelter
            expression = "SET #role = :role, shelter_id = :shelter"
        elif data.get("shelter_id") is not None:
            raise ApiError(400, "VALIDATION_ERROR", "Only shelter accounts have a shelter ID.")
        try:
            return users.update_item(
                Key={"user_id": target}, UpdateExpression=expression,
                ConditionExpression="attribute_exists(user_id)",
                ExpressionAttributeNames={"#role": "role"}, ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )["Attributes"]
        except ClientError as error:
            if error.response["Error"]["Code"] == "ConditionalCheckFailedException":
                raise ApiError(404, "NOT_FOUND", "User not found.") from error
            raise

    return dispatch(event, users, {"GET /me": lambda request, caller: caller,
                                   "PATCH /users/{id}/role": update_role})
