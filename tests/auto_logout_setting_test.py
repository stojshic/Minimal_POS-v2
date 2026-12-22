"""Admin-configured idle logout (seconds, 0 = never)."""
import pytest
from pydantic import ValidationError

import pos_api


@pytest.mark.parametrize("seconds", [0, 15, 86400])
def test_accepts_zero_and_positive(seconds):
    assert pos_api.StoreSettingsUpdate(auto_logout_seconds=seconds).auto_logout_seconds == seconds


@pytest.mark.parametrize("seconds", [-1, 86401])
def test_rejects_out_of_range(seconds):
    with pytest.raises(ValidationError):
        pos_api.StoreSettingsUpdate(auto_logout_seconds=seconds)
