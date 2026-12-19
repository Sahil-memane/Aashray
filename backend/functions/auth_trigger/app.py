import os
from datetime import datetime, timezone

import boto3
from botocore.exceptions import ClientError


def handler(event, context):
    if event["triggerSource"] != "PostConfirmation_ConfirmSignUp":
        return event
    attrs = event["request"]["userAttributes"]
    table = boto3.resource("dynamodb").Table(os.environ["USERS_TABLE"])
    try:
        table.put_item(
            Item={
                "user_id": attrs["sub"],
                "name": attrs.get("name") or attrs["email"].split("@")[0],
                "role": "VOLUNTEER",
                "created_at": datetime.now(timezone.utc).isoformat(),
            },
            ConditionExpression="attribute_not_exists(user_id)",
        )
    except ClientError as error:
        if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    boto3.client("cognito-idp").admin_add_user_to_group(
        UserPoolId=event["userPoolId"], Username=event["userName"], GroupName="volunteer"
    )
    return event
