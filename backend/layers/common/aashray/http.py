import json
import logging
from decimal import Decimal

from pydantic import ValidationError


class ApiError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code


def json_default(value):
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    raise TypeError(f"Cannot serialize {type(value).__name__}")


def parse_body(event, model_cls):
    raw = event.get("body")
    if raw is None or raw == "":
        raise ApiError(400, "VALIDATION_ERROR", "Request body is required.")
    try:
        payload = json.loads(raw)
    except ValueError as error:
        raise ApiError(400, "VALIDATION_ERROR", "Invalid JSON body.") from error
    if not isinstance(payload, dict):
        raise ApiError(400, "VALIDATION_ERROR", "JSON body must be an object.")
    try:
        return model_cls.model_validate(payload)
    except ValidationError as error:
        first = error.errors()[0]
        loc = ".".join(str(part) for part in first.get("loc", ()))
        msg = first.get("msg", "Invalid input.")
        detail = f"{loc}: {msg}" if loc else msg
        raise ApiError(400, "VALIDATION_ERROR", detail) from error


def query_param(event, name, default=None):
    params = event.get("queryStringParameters") or {}
    return params.get(name, default)


def dispatch(event, users, routes):
    status = 200
    try:
        claims = event.get("requestContext", {}).get("authorizer", {}).get("jwt", {}).get("claims", {})
        if not claims.get("sub") or claims.get("token_use") != "access":
            raise ApiError(401, "UNAUTHENTICATED", "Sign in to continue.")
        user = users.get_item(Key={"user_id": claims["sub"]}, ConsistentRead=True).get("Item")
        if not user:
            raise ApiError(403, "FORBIDDEN", "Account profile is unavailable.")
        route = routes.get(event.get("routeKey"))
        if not route:
            raise ApiError(404, "NOT_FOUND", "Route not found.")
        result = route(event, user)
        if isinstance(result, tuple) and len(result) == 2 and isinstance(result[0], int):
            status, body = result
        else:
            body = result
    except ApiError as error:
        status = error.status
        body = {"error": {"code": error.code, "message": str(error)}}
    except Exception:
        logging.exception("Request failed")
        status = 500
        body = {"error": {"code": "INTERNAL", "message": "Request failed."}}
    if status == 204:
        return {"statusCode": 204, "headers": {"Content-Type": "application/json"}, "body": ""}
    return {"statusCode": status, "headers": {"Content-Type": "application/json"},
            "body": json.dumps(body, default=json_default)}
