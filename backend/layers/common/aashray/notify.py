"""In-app notifications (DynamoDB, auto-deleted after 7 days) and coordinator email (SNS)."""

import logging
import os
import uuid
from datetime import datetime, timedelta, timezone

import boto3

KINDS = ("REROUTE", "RELEASED", "HANDED_OFF", "URGENT")
TTL_DAYS = 7


def timestamp(moment=None):
    """Fixed-width UTC timestamp, so sort keys compare correctly as text."""
    return (moment or datetime.now(timezone.utc)).astimezone(timezone.utc).isoformat(timespec="microseconds")


def notify(notifications, user_id, kind, message, claim_id=None, now=None, **extra):
    if kind not in KINDS:
        raise ValueError(f"Unknown notification type: {kind}")
    now = now or datetime.now(timezone.utc)
    item = {"user_id": user_id, "sort_key": f"{timestamp(now)}#{uuid.uuid4().hex[:8]}",
            "type": kind, "message": message, "read": False,
            "ttl": int((now + timedelta(days=TTL_DAYS)).timestamp())}
    if claim_id:
        item["claim_id"] = claim_id
    item.update(extra)  # e.g. can_decline=True shows a "Can't go" button for a redirect
    notifications.put_item(Item=item)
    return item


def publish_alert(subject, message, topic_arn=None, client=None):
    """Email the coordinators. Never raises: an alert failure must not undo a finished reroute."""
    topic_arn = topic_arn or os.environ.get("ALERT_TOPIC_ARN")
    if not topic_arn:
        return False
    try:
        (client or boto3.client("sns")).publish(TopicArn=topic_arn, Subject=subject[:100], Message=message)
        return True
    except Exception:
        logging.exception("Could not publish alert")
        return False
