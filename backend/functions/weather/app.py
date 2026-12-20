"""Scheduled forecast refresh (every 3 hours). Sets Shelters.tonight_min_c from Open-Meteo.

Open-Meteo needs no API key. Only a shelter's public latitude and longitude are sent. If a call
fails, the shelter keeps its previous value and is counted as failed.
"""

import json
import logging
import urllib.request
from datetime import datetime, timedelta, timezone

from botocore.exceptions import ClientError

from aashray.db import scan_all, table, to_decimal

IST = timezone(timedelta(hours=5, minutes=30))
URL = ("https://api.open-meteo.com/v1/forecast?latitude={lat:.4f}&longitude={lng:.4f}"
       "&daily=temperature_2m_min&timezone=Asia%2FKolkata&forecast_days=2")
NEW_DAY_HOUR = 6  # before 6 AM IST the coming dawn low is still today's entry


def fetch_forecast(lat, lng):
    with urllib.request.urlopen(URL.format(lat=lat, lng=lng), timeout=8) as response:
        return json.load(response)


def tonight_low(payload, now):
    """The night's minimum usually falls just before dawn. During the day and evening that is
    tomorrow's daily minimum (second entry); after midnight it is still today's (first entry)."""
    lows = payload["daily"]["temperature_2m_min"]
    value = lows[0 if now.astimezone(IST).hour < NEW_DAY_HOUR else 1]
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("Forecast has no temperature for tonight.")
    return float(value)


def refresh(shelters, fetch=fetch_forecast, now=None):
    now = now or datetime.now(timezone.utc)
    updated = failed = skipped = 0
    for shelter in scan_all(shelters):
        if not shelter.get("active", True) or "lat" not in shelter or "lng" not in shelter:
            skipped += 1
            continue
        try:
            low = tonight_low(fetch(float(shelter["lat"]), float(shelter["lng"])), now)
            shelters.update_item(
                Key={"shelter_id": shelter["shelter_id"]},
                UpdateExpression="SET tonight_min_c = :t, forecast_updated_at = :u",
                ConditionExpression="attribute_exists(shelter_id)",
                ExpressionAttributeValues={":t": to_decimal(low), ":u": now.isoformat()})
            updated += 1
        except ClientError as error:
            if error.response["Error"]["Code"] != "ConditionalCheckFailedException":  # deleted mid-run
                failed += 1
                logging.exception("Could not save forecast for %s", shelter["shelter_id"])
        except Exception:
            failed += 1  # keep the previous value
            logging.exception("Forecast failed for %s", shelter.get("shelter_id"))
    return {"updated": updated, "failed": failed, "skipped": skipped}


def handler(event, context):
    result = refresh(table("SHELTERS_TABLE"))
    print(json.dumps({"weather_refresh": result}))
    return result
