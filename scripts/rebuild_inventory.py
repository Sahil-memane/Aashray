"""Rebuild Station Inventory counts from existing non-demo Bundles.

Run once before enabling P8 inventory conditions on live data, and after any reseed.
Counts per (point_id, item_type):
  AVAILABLE -> available
  CLAIMED   -> reserved
  PICKED_UP -> in_transit
  DELIVERED -> delivered
"""

import os
from collections import defaultdict

import boto3


def resolve_tables() -> dict[str, str]:
    keys = {
        "bundles": "BUNDLES_TABLE",
        "inventory": "INVENTORY_TABLE",
    }
    if all(os.environ.get(v) for v in keys.values()):
        return {k: os.environ[v] for k, v in keys.items()}

    region = os.environ.get("AWS_REGION", "ap-south-1")
    stack_name = os.environ.get("STACK_NAME", "aashray")
    cfn = boto3.client("cloudformation", region_name=region)
    outputs = cfn.describe_stacks(StackName=stack_name)["Stacks"][0].get("Outputs", [])
    by_key = {o["OutputKey"]: o["OutputValue"] for o in outputs}
    return {
        "bundles": os.environ.get("BUNDLES_TABLE") or by_key["BundlesTable"],
        "inventory": os.environ.get("INVENTORY_TABLE") or by_key["InventoryTable"],
    }


def scan_all(tbl):
    items = []
    resp = tbl.scan()
    items.extend(resp.get("Items", []))
    while "LastEvaluatedKey" in resp:
        resp = tbl.scan(ExclusiveStartKey=resp["LastEvaluatedKey"])
        items.extend(resp.get("Items", []))
    return items


STATUS_COLUMN = {
    "AVAILABLE": "available",
    "CLAIMED": "reserved",
    "PICKED_UP": "in_transit",
    "DELIVERED": "delivered",
}


def rebuild(ddb, bundles_table_name: str, inventory_table_name: str) -> int:
    bundles_tbl = ddb.Table(bundles_table_name)
    inv_tbl = ddb.Table(inventory_table_name)

    counts: dict[tuple[str, str], dict[str, int]] = defaultdict(
        lambda: {"available": 0, "reserved": 0, "in_transit": 0, "delivered": 0}
    )
    for b in scan_all(bundles_tbl):
        if b.get("is_demo"):
            continue
        col = STATUS_COLUMN.get(b.get("status", ""))
        if not col:
            continue
        counts[(b["point_id"], b["item_type"])][col] += int(b["quantity"])

    existing = scan_all(inv_tbl)
    for row in existing:
        key = (row["point_id"], row["item_type"])
        if key not in counts:
            inv_tbl.delete_item(Key={"point_id": row["point_id"], "item_type": row["item_type"]})

    for (point_id, item_type), cols in sorted(counts.items()):
        inv_tbl.put_item(
            Item={
                "point_id": point_id,
                "item_type": item_type,
                **cols,
            }
        )
    return len(counts)


def main() -> None:
    region = os.environ.get("AWS_REGION", "ap-south-1")
    endpoint = os.environ.get("AWS_ENDPOINT_URL")
    ddb = boto3.resource("dynamodb", region_name=region, endpoint_url=endpoint)
    names = resolve_tables()
    rows = rebuild(ddb, names["bundles"], names["inventory"])
    print(f"Rebuilt inventory for {rows} (point, item_type) entries.")


if __name__ == "__main__":
    main()
