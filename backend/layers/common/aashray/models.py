from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ItemType = Literal["BLANKET", "JACKET_ADULT", "JACKET_CHILD", "SWEATER"]
BundleStatus = Literal["AVAILABLE", "CLAIMED", "PICKED_UP", "DELIVERED"]
RequestStatus = Literal["OPEN", "FULFILLED", "CANCELLED"]
RoleType = Literal["VOLUNTEER", "SHELTER", "COORDINATOR"]

BUNDLE_STATUSES: tuple[str, ...] = ("AVAILABLE", "CLAIMED", "PICKED_UP", "DELIVERED")
REQUEST_STATUSES: tuple[str, ...] = ("OPEN", "FULFILLED", "CANCELLED")


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CreatePlaceBody(StrictModel):
    name: str = Field(min_length=2, max_length=100)
    address: str = Field(min_length=2, max_length=200)
    city: str = Field(min_length=2, max_length=60)
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)


class CreateBundleBody(StrictModel):
    point_id: str = Field(min_length=1, max_length=64)
    item_type: ItemType
    quantity: int = Field(ge=1, le=20)


class CreateRequestBody(StrictModel):
    shelter_id: str = Field(min_length=1, max_length=64)
    item_type: ItemType
    quantity_needed: int = Field(ge=1, le=500)
    note: str | None = Field(default=None, max_length=200)


class ParseRequestBody(StrictModel):
    text: str = Field(min_length=1, max_length=500)


class CreateClaimBody(StrictModel):
    bundle_id: str = Field(min_length=1, max_length=64)
    request_id: str = Field(min_length=1, max_length=64)


class DeliverBody(StrictModel):
    handoff_code: str = Field(pattern=r"^\d{4}$")


class ReleaseBody(StrictModel):
    reason: str | None = Field(default=None, max_length=200)


class MarkReadBody(StrictModel):
    id: str = Field(min_length=1, max_length=200)


class StressBody(StrictModel):
    attempts: int = Field(ge=2, le=500)


class ShareLocationBody(StrictModel):
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)


class CoordBody(StrictModel):
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)


class OnRouteBody(StrictModel):
    start: CoordBody
    end: CoordBody
    depart_at: str | None = Field(default=None, max_length=40)
    max_extra_minutes: int = Field(default=10, ge=5, le=25)


class UpdateRequestBody(StrictModel):
    quantity_needed: int = Field(ge=0, le=500)
    version: int = Field(ge=1)
    note: str | None = Field(default=None, max_length=200)
