import os

from boto3.dynamodb.conditions import Key

from aashray.authz import allowed
from aashray.claims import (create_claim, deliver_claim, pickup_claim, public_claim,
                            release_claim)
from aashray.db import get_consistent, query_all, scan_all, table
from aashray.http import ApiError, dispatch, parse_body, query_param
from aashray.models import CreateClaimBody, DeliverBody, ReleaseBody

STATUSES = ("CLAIMED", "PICKED_UP", "DELIVERED", "RELEASED", "NEEDS_ATTENTION")


def clear_location(claim_id: str) -> None:
    loc_table = os.environ.get("VOLUNTEER_LOCATIONS_TABLE")
    if not loc_table:
        return
    try:
        table("VOLUNTEER_LOCATIONS_TABLE").delete_item(Key={"claim_id": claim_id})
    except Exception:
        pass


def handle(event, users, bundles, requests, claims):
    def claim_id_of(request):
        claim_id = (request.get("pathParameters") or {}).get("id")
        if not claim_id:
            raise ApiError(400, "VALIDATION_ERROR", "Missing claim ID.")
        return claim_id

    def authorize(caller, action, claim_id):
        """404 if the claim does not exist, 403 unless Cedar allows this caller."""
        claim = get_consistent(claims, claim_id=claim_id)
        if not claim:
            raise ApiError(404, "NOT_FOUND", "Claim not found.")
        if not allowed(caller, action, "Claim", claim_id, {"volunteer_id": claim["volunteer_id"]}):
            raise ApiError(403, "FORBIDDEN", "This is not your claim.")
        return claim

    def own_only(caller, claim):
        # Cedar lets coordinators do everything; pickup and delivery are the volunteer's own act.
        if claim["volunteer_id"] != caller["user_id"]:
            raise ApiError(403, "FORBIDDEN", "Only the claiming volunteer can do this.")

    def post_claim(request, caller):
        body = parse_body(request, CreateClaimBody)
        key = ((request.get("headers") or {}).get("idempotency-key") or "").strip()
        if not key or len(key) > 128:
            raise ApiError(400, "VALIDATION_ERROR", "An Idempotency-Key header (1 to 128 characters) is required.")
        if not allowed(caller, "claimBundle", "Bundle", body.bundle_id):
            raise ApiError(403, "FORBIDDEN", "Only volunteers can claim bundles.")
        status, claim = create_claim(caller["user_id"], key, body.bundle_id, body.request_id,
                                     tables=(bundles, requests, claims))
        return status, public_claim(claim, caller["role"])

    def list_claims(request, caller):
        wanted = query_param(request, "status")
        if wanted and wanted not in STATUSES:
            raise ApiError(400, "VALIDATION_ERROR", f"Invalid claim status: {wanted}")
        role = caller["role"]
        if role == "VOLUNTEER":
            items = query_all(claims, IndexName="volunteer-created-index",
                              KeyConditionExpression=Key("volunteer_id").eq(caller["user_id"]),
                              ScanIndexForward=False)
        elif role == "SHELTER":
            shelter_id = caller.get("shelter_id")
            if not shelter_id:
                raise ApiError(403, "FORBIDDEN", "Shelter account is not linked to a shelter.")
            items = []
            for req in query_all(requests, IndexName="shelter-created-index",
                                 KeyConditionExpression=Key("shelter_id").eq(shelter_id)):
                items += query_all(claims, IndexName="request-status-index",
                                   KeyConditionExpression=Key("request_id").eq(req["request_id"]))
        else:
            items = scan_all(claims)
        items = [c for c in items if not c.get("is_demo") and (not wanted or c["status"] == wanted)]
        items.sort(key=lambda c: c["created_at"], reverse=True)
        # Caretakers and coordinators see the code; volunteers must ask the caretaker for it.
        return {"items": [public_claim(c, role) if role != "SHELTER" else c for c in items]}

    def pickup(request, caller):
        claim_id = claim_id_of(request)
        own_only(caller, authorize(caller, "pickupClaim", claim_id))
        return public_claim(pickup_claim(claim_id, caller["user_id"],
                                         tables=(bundles, requests, claims)), caller["role"])

    def deliver(request, caller):
        claim_id = claim_id_of(request)
        own_only(caller, authorize(caller, "deliverClaim", claim_id))
        body = parse_body(request, DeliverBody)
        result = public_claim(deliver_claim(claim_id, caller["user_id"], body.handoff_code,
                                            tables=(bundles, requests, claims)), caller["role"])
        clear_location(claim_id)
        return result

    def release(request, caller):
        claim_id = claim_id_of(request)
        authorize(caller, "releaseClaim", claim_id)
        raw = request.get("body")
        body = parse_body(request, ReleaseBody) if raw else ReleaseBody()
        result = public_claim(release_claim(claim_id, caller, body.reason,
                                            tables=(bundles, requests, claims)), caller["role"])
        clear_location(claim_id)
        return result

    return dispatch(event, users, {
        "POST /claims": post_claim,
        "GET /claims": list_claims,
        "POST /claims/{id}/pickup": pickup,
        "POST /claims/{id}/deliver": deliver,
        "POST /claims/{id}/release": release,
    })


def handler(event, context):
    return handle(event, table("USERS_TABLE"), table("BUNDLES_TABLE"),
                  table("REQUESTS_TABLE"), table("CLAIMS_TABLE"))
