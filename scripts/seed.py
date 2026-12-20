"""Idempotent seed script for Aashray Phase 3 demo data (3 shelters, 2 points, 8 bundles, 4 requests)."""

import os
from datetime import datetime, timezone
from decimal import Decimal

import boto3


def resolve_tables() -> dict[str, str]:
    keys = {
        "shelters": "SHELTERS_TABLE",
        "points": "COLLECTION_POINTS_TABLE",
        "bundles": "BUNDLES_TABLE",
        "requests": "REQUESTS_TABLE",
    }
    if all(os.environ.get(env_name) for env_name in keys.values()):
        return {k: os.environ[env_name] for k, env_name in keys.items()}

    region = os.environ.get("AWS_REGION", "ap-south-1")
    stack_name = os.environ.get("STACK_NAME", "aashray")
    cfn = boto3.client("cloudformation", region_name=region)
    outputs = cfn.describe_stacks(StackName=stack_name)["Stacks"][0].get("Outputs", [])
    by_key = {o["OutputKey"]: o["OutputValue"] for o in outputs}
    return {
        "shelters": os.environ.get("SHELTERS_TABLE") or by_key["SheltersTable"],
        "points": os.environ.get("COLLECTION_POINTS_TABLE") or by_key["CollectionPointsTable"],
        "bundles": os.environ.get("BUNDLES_TABLE") or by_key["BundlesTable"],
        "requests": os.environ.get("REQUESTS_TABLE") or by_key["RequestsTable"],
        "inventory": os.environ.get("INVENTORY_TABLE") or by_key.get("InventoryTable", ""),
    }


def main() -> None:
    region = os.environ.get("AWS_REGION", "ap-south-1")
    endpoint = os.environ.get("AWS_ENDPOINT_URL")
    ddb = boto3.resource("dynamodb", region_name=region, endpoint_url=endpoint)
    names = resolve_tables()
    now = datetime.now(timezone.utc).isoformat()

    shelters = [
        {
            "shelter_id": "sh_01",
            "name": "Shivajinagar Night Shelter (Demo)",
            "address": "JM Road Corner, Shivajinagar",
            "city": "Pune",
            "lat": Decimal("18.5308"),
            "lng": Decimal("73.8475"),
            "active": True,
        },
        {
            "shelter_id": "sh_02",
            "name": "Yerwada Relief Home (Demo)",
            "address": "Jail Road, Yerwada",
            "city": "Pune",
            "lat": Decimal("18.5529"),
            "lng": Decimal("73.8797"),
            "active": True,
        },
        {
            "shelter_id": "sh_03",
            "name": "Hadapsar Winter Camp (Demo)",
            "address": "Solapur Highway, Hadapsar",
            "city": "Pune",
            "lat": Decimal("18.5089"),
            "lng": Decimal("73.9259"),
            "active": True,
        },
    ]

    points = [
        {
            "point_id": "pt_01",
            "name": "Kothrud Collection Hub",
            "address": "Paud Road, Kothrud",
            "city": "Pune",
            "lat": Decimal("18.5074"),
            "lng": Decimal("73.8077"),
            "active": True,
        },
        {
            "point_id": "pt_02",
            "name": "Aundh Community Desk",
            "address": "ITI Road, Aundh",
            "city": "Pune",
            "lat": Decimal("18.5580"),
            "lng": Decimal("73.8075"),
            "active": True,
        },
    ]

    bundles = [
        {"bundle_id": "b_01", "point_id": "pt_01", "item_type": "BLANKET", "quantity": 10},
        {"bundle_id": "b_02", "point_id": "pt_01", "item_type": "BLANKET", "quantity": 15},
        {"bundle_id": "b_03", "point_id": "pt_01", "item_type": "JACKET_ADULT", "quantity": 12},
        {"bundle_id": "b_04", "point_id": "pt_01", "item_type": "JACKET_CHILD", "quantity": 8},
        {"bundle_id": "b_05", "point_id": "pt_02", "item_type": "BLANKET", "quantity": 10},
        {"bundle_id": "b_06", "point_id": "pt_02", "item_type": "SWEATER", "quantity": 14},
        {"bundle_id": "b_07", "point_id": "pt_02", "item_type": "JACKET_ADULT", "quantity": 10},
        {"bundle_id": "b_08", "point_id": "pt_02", "item_type": "BLANKET", "quantity": 20},
    ]

    requests = [
        {
            "request_id": "r_01",
            "shelter_id": "sh_01",
            "item_type": "BLANKET",
            "quantity_needed": 40,
            "note": "Cold night intake at Shivajinagar",
        },
        {
            "request_id": "r_02",
            "shelter_id": "sh_02",
            "item_type": "JACKET_ADULT",
            "quantity_needed": 20,
            "note": "Outerwear needed for night shift arrivals",
        },
        {
            "request_id": "r_03",
            "shelter_id": "sh_03",
            "item_type": "BLANKET",
            "quantity_needed": 25,
            "note": "Extra bedding for open hall",
        },
        {
            "request_id": "r_04",
            "shelter_id": "sh_01",
            "item_type": "JACKET_CHILD",
            "quantity_needed": 10,
            "note": "Families with young children",
        },
    ]

    shelters_tbl = ddb.Table(names["shelters"])
    for item in shelters:
        shelters_tbl.put_item(Item=item)

    points_tbl = ddb.Table(names["points"])
    for item in points:
        points_tbl.put_item(Item=item)

    bundles_tbl = ddb.Table(names["bundles"])
    for b in bundles:
        bundles_tbl.put_item(
            Item={
                **b,
                "status": "AVAILABLE",
                "is_demo": False,
                "version": 1,
                "created_at": now,
            }
        )

    requests_tbl = ddb.Table(names["requests"])
    for r in requests:
        requests_tbl.put_item(
            Item={
                **r,
                "quantity_committed": 0,
                "quantity_delivered": 0,
                "quantity_remaining": r["quantity_needed"],
                "status": "OPEN",
                "is_demo": False,
                "version": 1,
                "created_at": now,
            }
        )

    print(
        f"Seeded {len(shelters)} shelters, {len(points)} points, "
        f"{len(bundles)} bundles, {len(requests)} requests."
    )
    if names.get("inventory"):
        from rebuild_inventory import rebuild
        rows = rebuild(ddb, names["bundles"], names["inventory"])
        print(f"Rebuilt inventory for {rows} station-item rows.")


if __name__ == "__main__":
    main()
