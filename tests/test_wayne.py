"""Exercise Wayne through Home Assistant's config flows and entities."""

from datetime import UTC, datetime, timedelta

import pytest
from homeassistant.config_entries import SOURCE_USER
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import async_fire_time_changed, async_mock_service

from custom_components.wayne_sourdough.const import DASHBOARD_PATH, DOMAIN

pytestmark = pytest.mark.asyncio

_PHONE = "mobile_app_wayne_test_phone"
_PANTRY = "sensor.wayne_test_pantry"
_TEMP_ATTRIBUTES = {"device_class": "temperature", "unit_of_measurement": "°F"}


def _local_datetime(hour, minute=0):
    return datetime(
        2026, 12, 2, hour, minute, tzinfo=dt_util.DEFAULT_TIME_ZONE
    ).astimezone(UTC)


def _entity(hass, entry, domain, key):
    return entity_registry.async_get(hass).async_get_entity_id(
        domain, DOMAIN, f"{entry.entry_id}_{key}"
    )


async def _setup(hass, **settings):
    form = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    assert form["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(form["flow_id"], settings)
    assert result["type"] is FlowResultType.CREATE_ENTRY, result
    await hass.async_block_till_done()
    return result["result"]


async def _options(hass, entry, **settings):
    form = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        form["flow_id"], settings
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY, result
    await hass.async_block_till_done()


async def _advance(hass, freezer, when):
    freezer.move_to(when)
    async_fire_time_changed(hass, when)
    await hass.async_block_till_done()


async def test_empty_setup_and_feeding_survive_reload(hass, freezer):
    """A phone and sensor are optional, and a logged feed survives reload."""
    started = _local_datetime(8)
    freezer.move_to(started)
    entry = await _setup(hass)
    status_id = _entity(hass, entry, "sensor", "status")
    sensor_id = _entity(hass, entry, "sensor", "pantry_temperature")
    feed_button = _entity(hass, entry, "button", "log_feeding")
    status = hass.states.get(status_id)
    assert status.state == "neutral"
    assert status.attributes["temperature"] == "unassigned"
    assert status.attributes["notifications"] == "pending"
    assert (
        status.attributes["next_feed"]
        == _local_datetime(18).astimezone(dt_util.DEFAULT_TIME_ZONE).isoformat()
    )
    assert hass.states.get(sensor_id).state == STATE_UNAVAILABLE

    await hass.services.async_call(
        "button", "press", {"entity_id": feed_button}, blocking=True
    )
    await hass.services.async_call(
        "button", "press", {"entity_id": feed_button}, blocking=True
    )
    assert hass.states.get(status_id).attributes["recent_feedings"] == [
        started.isoformat()
    ]
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert hass.states.get(status_id).attributes["recent_feedings"] == [
        started.isoformat()
    ]

    await _advance(hass, freezer, started + timedelta(days=2))
    assert hass.states.get(status_id).attributes["feeding"] == "overdue"
    assert hass.states.get(status_id).state == "angry"


async def test_edit_feed_time_and_prevent_repeat_notifications(hass, freezer):
    """Changing the daily cutoff is immediate and a feed skips the next push."""
    phone = async_mock_service(hass, "notify", _PHONE)
    freezer.move_to(_local_datetime(8))
    entry = await _setup(hass, phone=_PHONE)
    status_id = _entity(hass, entry, "sensor", "status")
    await _options(hass, entry, phone=_PHONE, daily_feed_time="10:30:00")

    await _advance(hass, freezer, _local_datetime(10, 29))
    assert not phone
    await _advance(hass, freezer, _local_datetime(10, 30))
    assert len(phone) == 1
    assert phone[0].data["data"]["url"] == DASHBOARD_PATH
    assert phone[0].data["data"]["clickAction"] == DASHBOARD_PATH
    assert hass.states.get(status_id).attributes["feeding"] == "due"

    await _options(hass, entry, phone=_PHONE, daily_feed_time="11:00:00")
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    await _advance(hass, freezer, _local_datetime(11))
    assert len(phone) == 1

    await _advance(hass, freezer, _local_datetime(8) + timedelta(days=1))
    await hass.services.async_call(
        "button",
        "press",
        {"entity_id": _entity(hass, entry, "button", "log_feeding")},
        blocking=True,
    )
    await _advance(hass, freezer, _local_datetime(11) + timedelta(days=1))
    assert len(phone) == 1


async def test_temperature_warning_continuity_and_recovery(hass, freezer):
    """Only an hour of valid out-of-range measurements confirms a warning."""
    phone = async_mock_service(hass, "notify", _PHONE)
    freezer.move_to(_local_datetime(8))
    hass.states.async_set(_PANTRY, "77", _TEMP_ATTRIBUTES)
    entry = await _setup(hass)
    await _options(hass, entry, phone=_PHONE, temperature_sensor=_PANTRY)
    status_id = _entity(hass, entry, "sensor", "status")
    temp_id = _entity(hass, entry, "sensor", "pantry_temperature")
    await hass.services.async_call(
        "button",
        "press",
        {"entity_id": _entity(hass, entry, "button", "log_feeding")},
        blocking=True,
    )
    assert hass.states.get(status_id).state == "happy"
    assert hass.states.get(temp_id).state == "25.0"

    hass.states.async_set(_PANTRY, "86", _TEMP_ATTRIBUTES)
    await hass.async_block_till_done()
    await _advance(hass, freezer, _local_datetime(8, 59))
    assert hass.states.get(status_id).state == "neutral"
    assert not phone
    hass.states.async_set(_PANTRY, STATE_UNAVAILABLE, _TEMP_ATTRIBUTES)
    await hass.async_block_till_done()
    assert hass.states.get(temp_id).state == STATE_UNAVAILABLE
    await _advance(hass, freezer, _local_datetime(9))
    assert not phone

    hass.states.async_set(_PANTRY, "86", _TEMP_ATTRIBUTES)
    await hass.async_block_till_done()
    await _advance(hass, freezer, _local_datetime(10))
    state = hass.states.get(status_id)
    assert state.state == "angry"
    assert state.attributes["recent_warnings"][0]["celsius"] == 30.0
    assert len(phone) == 1
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    await _advance(hass, freezer, _local_datetime(10, 1))
    assert len(phone) == 1

    hass.states.async_set(
        _PANTRY, "26", {**_TEMP_ATTRIBUTES, "unit_of_measurement": "°C"}
    )
    await hass.async_block_till_done()
    assert hass.states.get(status_id).state == "happy"
    assert hass.states.get(temp_id).state == "26.0"
    hass.states.async_set(
        _PANTRY, "22", {**_TEMP_ATTRIBUTES, "unit_of_measurement": "°C"}
    )
    await hass.async_block_till_done()
    await _advance(hass, freezer, _local_datetime(11, 1))
    assert len(phone) == 2
    assert hass.states.get(status_id).attributes["recent_warnings"][0]["side"] == "cool"
