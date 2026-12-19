#!/usr/bin/env bash
set -euo pipefail
# Use the stack outputs for USER_POOL_ID, USERS_TABLE and SHELTERS_TABLE.
python - <<'PY'
import os
from datetime import datetime, timezone
from decimal import Decimal

import boto3
from botocore.exceptions import ClientError

pool = os.environ["USER_POOL_ID"]
region = pool.split("_")[0]
idp = boto3.client("cognito-idp", region_name=region)
db = boto3.resource("dynamodb", region_name=region)
users = db.Table(os.environ["USERS_TABLE"])
shelters = db.Table(os.environ["SHELTERS_TABLE"])
roles = ["VOLUNTEER", "SHELTER", "COORDINATOR"]
passwords = {role: os.environ[f"DEMO_{role}_PASSWORD"] for role in roles}
shelter_id = os.environ.get("DEMO_SHELTER_ID", "demo-shelter")
try:
    shelters.put_item(Item={"shelter_id": shelter_id, "name": "Aashray Demo Shelter",
        "address": "Demo collection lane", "city": "Mumbai", "lat": Decimal("19.076"),
        "lng": Decimal("72.878"), "active": True}, ConditionExpression="attribute_not_exists(shelter_id)")
except ClientError as error:
    if error.response["Error"]["Code"] != "ConditionalCheckFailedException":
        raise
for role in roles:
    email = f"{role.lower()}@aashray.example.invalid"
    name = f"Demo {role.title()}"
    try:
        idp.admin_create_user(UserPoolId=pool, Username=email, MessageAction="SUPPRESS",
            UserAttributes=[{"Name": "email", "Value": email}, {"Name": "name", "Value": name},
                            {"Name": "email_verified", "Value": "true"}])
    except idp.exceptions.UsernameExistsException:
        pass
    # Reset the password and revoke previous sessions before granting demo privileges.
    idp.admin_set_user_password(UserPoolId=pool, Username=email, Password=passwords[role], Permanent=True)
    idp.admin_user_global_sign_out(UserPoolId=pool, Username=email)
    details = idp.admin_get_user(UserPoolId=pool, Username=email)
    sub = next(x["Value"] for x in details["UserAttributes"] if x["Name"] == "sub")
    idp.admin_add_user_to_group(UserPoolId=pool, Username=email, GroupName=role.lower())
    item = {"user_id": sub, "name": name, "role": role, "created_at": datetime.now(timezone.utc).isoformat()}
    if role == "SHELTER":
        item["shelter_id"] = shelter_id
    users.put_item(Item=item)
    print(role, email)
PY
