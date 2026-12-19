import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from functools import lru_cache

import boto3
from botocore.config import Config


@lru_cache(maxsize=1)
def get_ddb():
    return boto3.resource("dynamodb", config=Config(max_pool_connections=100))


def table(env_var: str):
    return get_ddb().Table(os.environ[env_var])


def get_consistent(tbl, **key):
    return tbl.get_item(Key=key, ConsistentRead=True).get("Item")


def scan_all(tbl, **kwargs):
    items = []
    resp = tbl.scan(**kwargs)
    items.extend(resp.get("Items", []))
    while "LastEvaluatedKey" in resp:
        resp = tbl.scan(ExclusiveStartKey=resp["LastEvaluatedKey"], **kwargs)
        items.extend(resp.get("Items", []))
    return items


def query_all(tbl, **kwargs):
    items = []
    resp = tbl.query(**kwargs)
    items.extend(resp.get("Items", []))
    while "LastEvaluatedKey" in resp:
        resp = tbl.query(ExclusiveStartKey=resp["LastEvaluatedKey"], **kwargs)
        items.extend(resp.get("Items", []))
    return items


def to_decimal(value: float) -> Decimal:
    return Decimal(str(round(value, 6)))


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"
