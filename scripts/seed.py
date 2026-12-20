"""Idempotent seed script for Aashray demo data (6 shelters, 2 points, 18 bundles, 10 requests, 7 active volunteers)."""

import argparse
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from email.utils import parsedate_to_datetime
from pathlib import Path

import boto3

sys.path.insert(0, str(Path(__file__).resolve().parent))

IST = timezone(timedelta(hours=5, minutes=30))
LOCATION_TTL_SECONDS = 600


def resolve_tables() -> dict[str, str]:
    region = os.environ.get("AWS_REGION", "ap-south-1")
    stack_name = os.environ.get("STACK_NAME", "aashray")
    cfn = boto3.client("cloudformation", region_name=region)
    stack = cfn.describe_stacks(StackName=stack_name)["Stacks"][0]
    by_out = {o["OutputKey"]: o["OutputValue"] for o in stack.get("Outputs", [])}
    resources = {
        r["LogicalResourceId"]: r["PhysicalResourceId"]
        for r in cfn.describe_stack_resources(StackName=stack_name)["StackResources"]
    }
    return {
        "shelters": os.environ.get("SHELTERS_TABLE") or by_out["SheltersTable"],
        "points": os.environ.get("COLLECTION_POINTS_TABLE") or by_out["CollectionPointsTable"],
        "bundles": os.environ.get("BUNDLES_TABLE") or by_out["BundlesTable"],
        "requests": os.environ.get("REQUESTS_TABLE") or by_out["RequestsTable"],
        "inventory": os.environ.get("INVENTORY_TABLE") or by_out.get("InventoryTable", ""),
        "claims": os.environ.get("CLAIMS_TABLE") or by_out.get("ClaimsTable", ""),
        "locations": os.environ.get("VOLUNTEER_LOCATIONS_TABLE") or by_out.get("VolunteerLocationsTable", ""),
        "users": os.environ.get("USERS_TABLE") or by_out.get("UsersTable", ""),
        "stock_events": os.environ.get("STOCK_EVENTS_TABLE") or by_out.get("StockEventsTable", "") or resources.get("StockEvents", ""),
        "notifications": os.environ.get("NOTIFICATIONS_TABLE") or resources.get("Notifications", ""),
    }


def _scan_all(tbl) -> list[dict]:
    items = []
    resp = tbl.scan()
    items.extend(resp.get("Items", []))
    while "LastEvaluatedKey" in resp:
        resp = tbl.scan(ExclusiveStartKey=resp["LastEvaluatedKey"])
        items.extend(resp.get("Items", []))
    return items


def _clear_table(ddb, name: str, keys: tuple[str, ...]) -> int:
    if not name:
        return 0
    tbl = ddb.Table(name)
    items = _scan_all(tbl)
    for item in items:
        tbl.delete_item(Key={k: item[k] for k in keys})
    return len(items)


VOLUNTEER_PINGS = [
    {
        "claim_id": "c_vol_01",
        "volunteer_id": "demo-volunteer-2",
        "lat": Decimal("18.5210"),
        "lng": Decimal("73.8415"),
    },
    {
        "claim_id": "c_vol_02",
        "volunteer_id": "demo-volunteer-3",
        "lat": Decimal("18.5145"),
        "lng": Decimal("73.8460"),
    },
    {
        "claim_id": "c_vol_03",
        "volunteer_id": "demo-volunteer-4",
        "lat": Decimal("18.4740"),
        "lng": Decimal("73.8490"),
    },
    {
        "claim_id": "c_vol_04",
        "volunteer_id": "demo-volunteer-5",
        "lat": Decimal("18.5450"),
        "lng": Decimal("73.8220"),
    },
    {
        "claim_id": "c_vol_06",
        "volunteer_id": "demo-volunteer-6",
        "lat": Decimal("18.5245"),
        "lng": Decimal("73.8412"),
    },
    {
        "claim_id": "c_vol_07",
        "volunteer_id": "demo-volunteer-7",
        "lat": Decimal("18.5345"),
        "lng": Decimal("73.8330"),
    },
    {
        "claim_id": "c_vol_08",
        "volunteer_id": "demo-volunteer-8",
        "lat": Decimal("18.5415"),
        "lng": Decimal("73.8290"),
    },
]


def _server_now(ddb) -> datetime:
    """Read server UTC clock from the endpoint Date header so local clock skew cannot expire fresh pings."""
    try:
        endpoint = ddb.meta.client._endpoint.host
        req = urllib.request.Request(endpoint, method="HEAD")
        try:
            with urllib.request.urlopen(req, timeout=3) as resp:
                hdr = resp.headers.get("Date")
        except urllib.error.HTTPError as err:
            hdr = err.headers.get("Date") if err.headers else None
        if hdr:
            return parsedate_to_datetime(hdr).astimezone(timezone.utc)
    except Exception:
        pass
    return datetime.now(timezone.utc)


def pulse_volunteer_locations(ddb, names: dict[str, str]) -> int:
    """Refresh active demo volunteer GPS pings so they stay inside the 2-minute live map window."""
    if not names.get("locations") or not names.get("claims"):
        return 0
    claims_tbl = ddb.Table(names["claims"])
    loc_tbl = ddb.Table(names["locations"])
    now = _server_now(ddb)
    ttl = int(now.timestamp()) + LOCATION_TTL_SECONDS
    updated = 0
    for ping in VOLUNTEER_PINGS:
        claim = claims_tbl.get_item(Key={"claim_id": ping["claim_id"]}, ConsistentRead=True).get("Item")
        if claim and claim.get("status") in ("CLAIMED", "PICKED_UP"):
            loc_tbl.put_item(
                Item={
                    **ping,
                    "updated_at": now.isoformat(),
                    "ttl": ttl,
                }
            )
            updated += 1
    return updated


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed Aashray demo data.")
    parser.add_argument(
        "--pulse",
        action="store_true",
        help="Refresh only active simulated volunteer map locations without resetting stock or requests.",
    )
    parser.add_argument(
        "--watch",
        action="store_true",
        help="Keep refreshing simulated volunteer map locations every 60s until interrupted (Ctrl+C).",
    )
    args = parser.parse_args()

    region = os.environ.get("AWS_REGION", "ap-south-1")
    endpoint = os.environ.get("AWS_ENDPOINT_URL")
    ddb = boto3.resource("dynamodb", region_name=region, endpoint_url=endpoint)
    names = resolve_tables()

    if args.watch:
        print("Watching active simulated volunteer map positions (Ctrl+C to stop)...")
        try:
            while True:
                count = pulse_volunteer_locations(ddb, names)
                print(f"[{datetime.now(IST).strftime('%H:%M:%S')} IST] Refreshed {count} active volunteer positions.", flush=True)
                time.sleep(60)
        except KeyboardInterrupt:
            print("\nStopped.")
        return

    if args.pulse:
        count = pulse_volunteer_locations(ddb, names)
        print(f"Refreshed {count} active volunteer map positions.")
        return

    now_dt = _server_now(ddb)
    now = now_dt.isoformat()
    two_days_ago_dt = now_dt - timedelta(days=2)
    two_days_ago_iso = two_days_ago_dt.isoformat()
    two_days_ago_ist = two_days_ago_dt.astimezone(IST).date().isoformat()
    today_ist = now_dt.astimezone(IST).date().isoformat()
    expires_at = (now_dt + timedelta(hours=6)).isoformat()

    # Clear transient state and stale demo test items before reseeding cleanly
    _clear_table(ddb, names.get("claims", ""), ("claim_id",))
    _clear_table(ddb, names.get("locations", ""), ("claim_id",))
    _clear_table(ddb, names.get("stock_events", ""), ("station", "sort_key"))
    _clear_table(ddb, names.get("notifications", ""), ("user_id", "sort_key"))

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
        {
            "shelter_id": "sh_04",
            "name": "Swargate Shelter Home (Demo)",
            "address": "ST Stand Road, Swargate",
            "city": "Pune",
            "lat": Decimal("18.5018"),
            "lng": Decimal("73.8636"),
            "active": True,
        },
        {
            "shelter_id": "sh_05",
            "name": "Pimpri Night Refuge (Demo)",
            "address": "Station Road, Pimpri",
            "city": "Pune",
            "lat": Decimal("18.6279"),
            "lng": Decimal("73.8009"),
            "active": True,
            "last_served_date": today_ist,
        },
        {
            "shelter_id": "sh_06",
            "name": "Katraj Winter Shelter (Demo)",
            "address": "Pune-Satara Road, Katraj",
            "city": "Pune",
            "lat": Decimal("18.4529"),
            "lng": Decimal("73.8652"),
            "active": True,
            "last_served_date": two_days_ago_ist,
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

    extra_volunteers = [
        {"user_id": "demo-volunteer-2", "name": "Aarav Kulkarni (Demo Volunteer)", "role": "VOLUNTEER"},
        {"user_id": "demo-volunteer-3", "name": "Priya Deshmukh (Demo Volunteer)", "role": "VOLUNTEER"},
        {"user_id": "demo-volunteer-4", "name": "Rohan Patil (Demo Volunteer)", "role": "VOLUNTEER"},
        {"user_id": "demo-volunteer-5", "name": "Meera Joshi (Demo Volunteer)", "role": "VOLUNTEER"},
        {"user_id": "demo-volunteer-6", "name": "Kabir Sharma (Demo Volunteer)", "role": "VOLUNTEER"},
        {"user_id": "demo-volunteer-7", "name": "Ananya Gokhale (Demo Volunteer)", "role": "VOLUNTEER"},
        {"user_id": "demo-volunteer-8", "name": "Vikram Nair (Demo Volunteer)", "role": "VOLUNTEER"},
    ]

    bundles = [
        # Available stock ready to claim
        {"bundle_id": "b_01", "point_id": "pt_01", "item_type": "BLANKET", "quantity": 10, "status": "AVAILABLE"},
        {"bundle_id": "b_02", "point_id": "pt_01", "item_type": "BLANKET", "quantity": 15, "status": "AVAILABLE"},
        {"bundle_id": "b_03", "point_id": "pt_01", "item_type": "JACKET_ADULT", "quantity": 12, "status": "AVAILABLE"},
        {"bundle_id": "b_04", "point_id": "pt_01", "item_type": "JACKET_CHILD", "quantity": 8, "status": "AVAILABLE"},
        {"bundle_id": "b_05", "point_id": "pt_02", "item_type": "BLANKET", "quantity": 10, "status": "AVAILABLE"},
        {"bundle_id": "b_06", "point_id": "pt_02", "item_type": "SWEATER", "quantity": 14, "status": "AVAILABLE"},
        {"bundle_id": "b_07", "point_id": "pt_02", "item_type": "JACKET_ADULT", "quantity": 10, "status": "AVAILABLE"},
        {"bundle_id": "b_08", "point_id": "pt_02", "item_type": "BLANKET", "quantity": 20, "status": "AVAILABLE"},
        {"bundle_id": "b_09", "point_id": "pt_01", "item_type": "SWEATER", "quantity": 12, "status": "AVAILABLE"},
        {"bundle_id": "b_10", "point_id": "pt_02", "item_type": "JACKET_CHILD", "quantity": 6, "status": "AVAILABLE"},
        # Active deliveries in progress by simulated volunteers
        {"bundle_id": "b_11", "point_id": "pt_01", "item_type": "BLANKET", "quantity": 12, "status": "PICKED_UP", "active_claim_id": "c_vol_01", "version": 3},
        {"bundle_id": "b_12", "point_id": "pt_02", "item_type": "SWEATER", "quantity": 10, "status": "PICKED_UP", "active_claim_id": "c_vol_02", "version": 3},
        {"bundle_id": "b_13", "point_id": "pt_01", "item_type": "BLANKET", "quantity": 12, "status": "PICKED_UP", "active_claim_id": "c_vol_03", "version": 3},
        {"bundle_id": "b_14", "point_id": "pt_02", "item_type": "JACKET_ADULT", "quantity": 10, "status": "CLAIMED", "active_claim_id": "c_vol_04", "version": 2},
        # Completed delivery so Pimpri (sh_05) displays as Covered (green)
        {"bundle_id": "b_15", "point_id": "pt_02", "item_type": "SWEATER", "quantity": 10, "status": "DELIVERED", "active_claim_id": "c_vol_05", "version": 4},
        # 3 additional active deliveries headed to Shivajinagar Night Shelter (sh_01)
        {"bundle_id": "b_16", "point_id": "pt_02", "item_type": "SWEATER", "quantity": 10, "status": "PICKED_UP", "active_claim_id": "c_vol_06", "version": 3},
        {"bundle_id": "b_17", "point_id": "pt_01", "item_type": "JACKET_CHILD", "quantity": 8, "status": "PICKED_UP", "active_claim_id": "c_vol_07", "version": 3},
        {"bundle_id": "b_18", "point_id": "pt_02", "item_type": "JACKET_ADULT", "quantity": 10, "status": "CLAIMED", "active_claim_id": "c_vol_08", "version": 2},
    ]

    requests = [
        {
            "request_id": "r_01",
            "shelter_id": "sh_01",
            "item_type": "BLANKET",
            "quantity_needed": 40,
            "quantity_committed": 12,
            "quantity_delivered": 0,
            "quantity_remaining": 28,
            "status": "OPEN",
            "note": "Cold night intake at Shivajinagar",
        },
        {
            "request_id": "r_02",
            "shelter_id": "sh_02",
            "item_type": "JACKET_ADULT",
            "quantity_needed": 20,
            "quantity_committed": 0,
            "quantity_delivered": 0,
            "quantity_remaining": 20,
            "status": "OPEN",
            "note": "Outerwear needed for night shift arrivals",
        },
        {
            "request_id": "r_03",
            "shelter_id": "sh_03",
            "item_type": "BLANKET",
            "quantity_needed": 25,
            "quantity_committed": 0,
            "quantity_delivered": 0,
            "quantity_remaining": 25,
            "status": "OPEN",
            "note": "Extra bedding for open hall",
        },
        {
            "request_id": "r_04",
            "shelter_id": "sh_01",
            "item_type": "JACKET_CHILD",
            "quantity_needed": 18,
            "quantity_committed": 8,
            "quantity_delivered": 0,
            "quantity_remaining": 10,
            "status": "OPEN",
            "note": "Families with young children",
        },
        {
            "request_id": "r_05",
            "shelter_id": "sh_04",
            "item_type": "SWEATER",
            "quantity_needed": 24,
            "quantity_committed": 10,
            "quantity_delivered": 0,
            "quantity_remaining": 14,
            "status": "OPEN",
            "note": "Evening commuters & night sleepers",
        },
        {
            "request_id": "r_06",
            "shelter_id": "sh_06",
            "item_type": "BLANKET",
            "quantity_needed": 30,
            "quantity_committed": 12,
            "quantity_delivered": 0,
            "quantity_remaining": 18,
            "status": "OPEN",
            "note": "Hilltop chill at Katraj camp",
            "created_at": two_days_ago_iso,
        },
        {
            "request_id": "r_07",
            "shelter_id": "sh_03",
            "item_type": "JACKET_ADULT",
            "quantity_needed": 10,
            "quantity_committed": 10,
            "quantity_delivered": 0,
            "quantity_remaining": 0,
            "status": "OPEN",
            "note": "Night outreach dispatch",
        },
        {
            "request_id": "r_08",
            "shelter_id": "sh_05",
            "item_type": "SWEATER",
            "quantity_needed": 10,
            "quantity_committed": 0,
            "quantity_delivered": 10,
            "quantity_remaining": 0,
            "status": "FULFILLED",
            "note": "Earlier intake covered",
        },
        {
            "request_id": "r_09",
            "shelter_id": "sh_01",
            "item_type": "SWEATER",
            "quantity_needed": 25,
            "quantity_committed": 10,
            "quantity_delivered": 0,
            "quantity_remaining": 15,
            "status": "OPEN",
            "note": "Night arrivals needing warm sweaters",
        },
        {
            "request_id": "r_10",
            "shelter_id": "sh_01",
            "item_type": "JACKET_ADULT",
            "quantity_needed": 22,
            "quantity_committed": 10,
            "quantity_delivered": 0,
            "quantity_remaining": 12,
            "status": "OPEN",
            "note": "Heavy jackets for outdoor sleepers",
        },
    ]

    claims = [
        {
            "claim_id": "c_vol_01",
            "bundle_id": "b_11",
            "request_id": "r_01",
            "volunteer_id": "demo-volunteer-2",
            "point_id": "pt_01",
            "shelter_id": "sh_01",
            "item_type": "BLANKET",
            "quantity": 12,
            "status": "PICKED_UP",
            "handoff_code": "4821",
            "failed_code_attempts": 0,
            "version": 2,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
        {
            "claim_id": "c_vol_02",
            "bundle_id": "b_12",
            "request_id": "r_05",
            "volunteer_id": "demo-volunteer-3",
            "point_id": "pt_02",
            "shelter_id": "sh_04",
            "item_type": "SWEATER",
            "quantity": 10,
            "status": "PICKED_UP",
            "handoff_code": "6394",
            "failed_code_attempts": 0,
            "version": 2,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
        {
            "claim_id": "c_vol_03",
            "bundle_id": "b_13",
            "request_id": "r_06",
            "volunteer_id": "demo-volunteer-4",
            "point_id": "pt_01",
            "shelter_id": "sh_06",
            "item_type": "BLANKET",
            "quantity": 12,
            "status": "PICKED_UP",
            "handoff_code": "7158",
            "failed_code_attempts": 0,
            "version": 2,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
        {
            "claim_id": "c_vol_04",
            "bundle_id": "b_14",
            "request_id": "r_07",
            "volunteer_id": "demo-volunteer-5",
            "point_id": "pt_02",
            "shelter_id": "sh_03",
            "item_type": "JACKET_ADULT",
            "quantity": 10,
            "status": "CLAIMED",
            "handoff_code": "2940",
            "failed_code_attempts": 0,
            "version": 1,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
        {
            "claim_id": "c_vol_05",
            "bundle_id": "b_15",
            "request_id": "r_08",
            "volunteer_id": "demo-volunteer-2",
            "point_id": "pt_02",
            "shelter_id": "sh_05",
            "item_type": "SWEATER",
            "quantity": 10,
            "status": "DELIVERED",
            "handoff_code": "1503",
            "failed_code_attempts": 0,
            "version": 3,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
        {
            "claim_id": "c_vol_06",
            "bundle_id": "b_16",
            "request_id": "r_09",
            "volunteer_id": "demo-volunteer-6",
            "point_id": "pt_02",
            "shelter_id": "sh_01",
            "item_type": "SWEATER",
            "quantity": 10,
            "status": "PICKED_UP",
            "handoff_code": "3579",
            "failed_code_attempts": 0,
            "version": 2,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
        {
            "claim_id": "c_vol_07",
            "bundle_id": "b_17",
            "request_id": "r_04",
            "volunteer_id": "demo-volunteer-7",
            "point_id": "pt_01",
            "shelter_id": "sh_01",
            "item_type": "JACKET_CHILD",
            "quantity": 8,
            "status": "PICKED_UP",
            "handoff_code": "8142",
            "failed_code_attempts": 0,
            "version": 2,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
        {
            "claim_id": "c_vol_08",
            "bundle_id": "b_18",
            "request_id": "r_10",
            "volunteer_id": "demo-volunteer-8",
            "point_id": "pt_02",
            "shelter_id": "sh_01",
            "item_type": "JACKET_ADULT",
            "quantity": 10,
            "status": "CLAIMED",
            "handoff_code": "5906",
            "failed_code_attempts": 0,
            "version": 1,
            "is_demo": False,
            "created_at": now,
            "expires_at": expires_at,
        },
    ]

    shelters_tbl = ddb.Table(names["shelters"])
    for item in shelters:
        shelters_tbl.put_item(Item=item)

    points_tbl = ddb.Table(names["points"])
    for item in points:
        points_tbl.put_item(Item=item)

    if names.get("users"):
        users_tbl = ddb.Table(names["users"])
        for u in extra_volunteers:
            users_tbl.put_item(Item={**u, "created_at": now})

    seed_bundle_ids = {b["bundle_id"] for b in bundles}
    bundles_tbl = ddb.Table(names["bundles"])
    for item in _scan_all(bundles_tbl):
        if item.get("is_demo") or item["bundle_id"] not in seed_bundle_ids:
            bundles_tbl.delete_item(Key={"bundle_id": item["bundle_id"]})
    for b in bundles:
        bundles_tbl.put_item(
            Item={
                "is_demo": False,
                "version": 1,
                "created_at": now,
                **b,
            }
        )

    seed_request_ids = {r["request_id"] for r in requests}
    requests_tbl = ddb.Table(names["requests"])
    for item in _scan_all(requests_tbl):
        if item.get("is_demo") or item["request_id"] not in seed_request_ids:
            requests_tbl.delete_item(Key={"request_id": item["request_id"]})
    for r in requests:
        requests_tbl.put_item(
            Item={
                "is_demo": False,
                "version": 1,
                "created_at": now,
                **r,
            }
        )

    if names.get("claims"):
        claims_tbl = ddb.Table(names["claims"])
        for c in claims:
            claims_tbl.put_item(Item=c)

    pulsed = pulse_volunteer_locations(ddb, names)

    print(
        f"Seeded {len(shelters)} shelters, {len(points)} points, "
        f"{len(bundles)} bundles, {len(requests)} requests, "
        f"{len(claims)} claims, {pulsed} active volunteer locations."
    )
    if names.get("inventory"):
        from rebuild_inventory import rebuild

        rows = rebuild(ddb, names["bundles"], names["inventory"])
        print(f"Rebuilt inventory for {rows} station-item rows.")


if __name__ == "__main__":
    main()
