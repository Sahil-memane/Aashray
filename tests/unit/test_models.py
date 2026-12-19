import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend/layers/common"))
from aashray.models import (
    CreateBundleBody,
    CreatePlaceBody,
    CreateRequestBody,
    UpdateRequestBody,
)


def test_place_rejects_unknown_fields_and_invalid_coords():
    with pytest.raises(ValidationError):
        CreatePlaceBody(
            name="Test", address="Line 1", city="Pune", lat=18.5, lng=73.8, extra_field=1
        )
    with pytest.raises(ValidationError):
        CreatePlaceBody(name="Test", address="Line 1", city="Pune", lat=95.0, lng=73.8)


def test_bundle_quantity_bounds():
    ok = CreateBundleBody(point_id="pt_01", item_type="BLANKET", quantity=20)
    assert ok.quantity == 20
    for bad in (0, 21):
        with pytest.raises(ValidationError):
            CreateBundleBody(point_id="pt_01", item_type="BLANKET", quantity=bad)
    with pytest.raises(ValidationError):
        CreateBundleBody(point_id="pt_01", item_type="FOOD", quantity=5)


def test_request_quantity_bounds():
    ok = CreateRequestBody(shelter_id="sh_01", item_type="SWEATER", quantity_needed=500)
    assert ok.quantity_needed == 500
    with pytest.raises(ValidationError):
        CreateRequestBody(shelter_id="sh_01", item_type="SWEATER", quantity_needed=0)
    upd = UpdateRequestBody(quantity_needed=0, version=1)
    assert upd.quantity_needed == 0
    with pytest.raises(ValidationError):
        UpdateRequestBody(quantity_needed=501, version=1)
