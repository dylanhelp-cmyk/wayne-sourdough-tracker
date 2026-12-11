"""Exercise Wayne through Home Assistant's config flows and entities."""

from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from homeassistant.config_entries import SOURCE_USER
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import entity_registry
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import (
    MockConfigEntry,
    async_fire_time_changed,
    async_mock_service,
)

from custom_components.wayne_sourdough.const import DASHBOARD_PATH, DOMAIN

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
    form = await hass.config_entries.options.async_configure(
        form["flow_id"], {"next_step_id": "settings"}
    )
    result = await hass.config_entries.options.async_configure(
        form["flow_id"], settings
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY, result
    await hass.async_block_till_done()


async def _advance(hass, freezer, when):
    freezer.move_to(when)
    async_fire_time_changed(hass, when)
    await hass.async_block_till_done()


async def test_history_options_delete_selected_records_and_scope_recorder(
    hass, freezer
):
    """Require confirmation and keep cleanup confined to selected Wayne history."""
    moment = _local_datetime(8)
    freezer.move_to(moment)
    entry = await _setup(hass, daily_feed_time="10:30:00")
    tracker = entry.runtime_data
    await tracker.async_dashboard_action(
        "experiment_start", {"name": "Ratios", "a": "Small", "b": "Large"}
    )
    await tracker.async_log_feed([10, 20, 20], "a", moment.isoformat())
    await tracker.async_dashboard_action(
        "measure_rise",
        {"feed": moment.isoformat(), "height_start_mm": 15, "height_finish_mm": 35},
    )
    later = moment + timedelta(minutes=1)
    await _advance(hass, freezer, later)
    await tracker.async_log_feed()

    form = await hass.config_entries.options.async_init(entry.entry_id)
    flow = form["flow_id"]

    async def step(**data):
        return await hass.config_entries.options.async_configure(flow, data)

    assert (await step(next_step_id="history"))["step_id"] == "history"
    assert (await step(next_step_id="history_category"))[
        "step_id"
    ] == "history_category"
    records = await step(category="experiments")
    assert records["description_placeholders"]["count"] == "1"
    assert records["data_schema"]({}) == {"records": []}
    assert (await step(records=[moment.isoformat()]))["step_id"] == "confirm_history"
    unconfirmed = await step(confirm=False)
    assert unconfirmed["errors"] == {"confirm": "confirmation_required"}
    assert tracker.dashboard_data()["active_experiment"] == moment.isoformat()
    assert (await step(confirm=True))["step_id"] == "history"
    assert tracker.dashboard_data()["experiments"] == {}
    first = tracker.history_records("feeds")[moment.isoformat()]
    assert first["rise_mm"] == 20
    assert first["ratio"] == "1:2:2"
    assert "experiment" not in first and "variant" not in first

    await step(next_step_id="history_category")
    records = await step(category="feeds")
    assert records["description_placeholders"]["count"] == "2"
    await step(records=[moment.isoformat()])
    await step(confirm=True)
    assert list(tracker.history_records("feeds")) == [later.isoformat()]
    assert not tracker.history_records("measurements")
    assert entry.data["daily_feed_time"] == "10:30:00"

    calls = async_mock_service(hass, "recorder", "purge_entities")
    temp_id = _entity(hass, entry, "sensor", "pantry_temperature")
    recorded = await step(next_step_id="recorded_history")
    assert recorded["step_id"] == "recorded_history"
    assert recorded["data_schema"]({})["entities"] == []
    assert (await step(entities=[temp_id], keep_days=7, statistics=True))[
        "step_id"
    ] == "confirm_recorded"
    assert not calls
    with patch(
        "custom_components.wayne_sourdough.history.get_instance"
    ) as get_recorder:
        assert (await step(confirm=True))["step_id"] == "history"
        get_recorder.return_value.async_clear_statistics.assert_called_once_with(
            [temp_id]
        )
    assert len(calls) == 1
    assert calls[0].data == {"entity_id": [temp_id], "keep_days": 7}

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert list(entry.runtime_data.history_records("feeds")) == [later.isoformat()]
    assert entry.runtime_data.history_records("experiments") == {}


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


async def _dashboard_command(client, command, **values):
    await client.send_json_auto_id({"type": f"{DOMAIN}/{command}", **values})
    response = await client.receive_json()
    assert response["success"], response
    return response["result"]


async def test_rise_experiments_and_legacy_feeds(
    hass, hass_ws_client, hass_storage, freezer
):
    """Archived logs survive and only measured feeds compare by ratio and temperature."""
    client = await hass_ws_client()
    start = _local_datetime(8)
    freezer.move_to(start)
    legacy = (start - timedelta(days=1)).isoformat()
    entry = MockConfigEntry(domain=DOMAIN, data={"temperature_sensor": _PANTRY})
    entry.add_to_hass(hass)
    hass_storage[f"{DOMAIN}.{entry.entry_id}"] = {
        "version": 1,
        "minor_version": 1,
        "key": f"{DOMAIN}.{entry.entry_id}",
        "data": {
            "started": legacy,
            "feeds": [legacy],
            "feed_details": {legacy: {"rating": "good"}},
            "manual_temperatures": {legacy: 24},
            "warnings": [],
            "active_warning": None,
            "reminder_day": None,
        },
    }
    hass.states.async_set(_PANTRY, "77", _TEMP_ATTRIBUTES)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    initial = await _dashboard_command(client, "dashboard")
    assert initial["feeds"] == [{"time": legacy}]
    assert initial["comparison"] == {"groups": [], "incomplete": 0}
    assert "manual_temperatures" not in initial
    tracker = entry.runtime_data
    assert tracker.history_records("ratings")[legacy]["rating"] == "good"
    assert tracker.history_records("manual_temperatures")[legacy]["celsius"] == 24
    await _dashboard_command(
        client,
        "change",
        action="measure_rise",
        data={"feed": legacy, "height_start_mm": 25, "height_finish_mm": 20},
    )
    await _dashboard_command(
        client, "change", action="preset", data={"amounts": [15, 30, 30]}
    )
    await _dashboard_command(
        client,
        "change",
        action="experiment_start",
        data={
            "name": "Overnight feeds",
            "a": "Usual",
            "b": "Larger feed",
        },
    )
    flags = await _dashboard_command(client, "dashboard")
    trial = flags["active_experiment"]
    await _dashboard_command(
        client,
        "change",
        action="log",
        data={
            "amounts": [12.5, 25, 25],
            "experiment": trial,
            "variant": "a",
        },
    )
    await _dashboard_command(
        client,
        "change",
        action="measure_rise",
        data={
            "feed": start.isoformat(),
            "height_start_mm": 10,
            "height_finish_mm": 45,
        },
    )
    await _dashboard_command(
        client, "change", action="experiment_finish", data={"experiment": trial}
    )
    after = await _dashboard_command(client, "dashboard")
    assert after["preset_ratio"] == "1:2:2"
    assert after["active_experiment"] is None
    assert after["feeds"][0]["rise_mm"] == 35
    assert after["comparison"] == {
        "groups": [
            {
                "experiment": trial,
                "variant": "a",
                "ratio": "1:2:2",
                "band": 24,
                "measured": 1,
                "rise_total_mm": 35,
            }
        ],
        "incomplete": 1,
    }
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert (await _dashboard_command(client, "dashboard"))["comparison"] == after[
        "comparison"
    ]
    await client.close()


async def test_backdated_feeds_and_measurements(hass, hass_ws_client, freezer):
    """Backfill actual times and calculate rise without changing the live sensor."""
    client = await hass_ws_client()
    started = _local_datetime(8)
    freezer.move_to(started)
    hass.states.async_set(_PANTRY, "77", _TEMP_ATTRIBUTES)
    entry = await _setup(hass, temperature_sensor=_PANTRY, daily_feed_time="18:00:00")

    async def change(action, **data):
        return await _dashboard_command(client, "change", action=action, data=data)

    await change("preset", amounts=[15, 30, 30])
    await hass.services.async_call(
        "button",
        "press",
        {"entity_id": _entity(hass, entry, "button", "log_feeding")},
        blocking=True,
    )
    earlier = started - timedelta(hours=1, days=1)
    local = (
        earlier.astimezone(dt_util.DEFAULT_TIME_ZONE)
        .replace(tzinfo=None)
        .isoformat(timespec="minutes")
    )
    await change("log_past", at=local, amounts=[10, 20, 20])
    await change("log_past", at=(earlier - timedelta(days=1)).isoformat())
    for invalid_at in (local, (started + timedelta(hours=1)).isoformat()):
        await client.send_json_auto_id(
            {
                "type": f"{DOMAIN}/change",
                "action": "log_past",
                "data": {"at": invalid_at},
            }
        )
        assert not (await client.receive_json())["success"]

    feed = earlier.isoformat()
    await change("measure_rise", feed=feed, height_start_mm=25)
    pending = (await _dashboard_command(client, "dashboard"))["feeds"][1]
    assert pending["height_start_mm"] == 25 and "rise_mm" not in pending
    await change("measure_rise", feed=feed, height_start_mm=25, height_finish_mm=67.5)
    for action, payload in (
        ("rate", {"feed": feed, "rating": "good"}),
        ("log_temperature", {"at": local, "celsius": 35.1}),
        (
            "log_past",
            {"at": (earlier - timedelta(days=3)).isoformat(), "celsius": 24.5},
        ),
    ):
        await client.send_json_auto_id(
            {"type": f"{DOMAIN}/change", "action": action, "data": payload}
        )
        assert not (await client.receive_json())["success"]

    data = await _dashboard_command(client, "dashboard")
    assert data["feeds"][0]["time"] == started.isoformat()
    assert data["feeds"][1]["rise_mm"] == 42.5
    assert data["feeds"][1]["celsius"] is None
    assert data["feeds"][2]["amounts"] is None and data["feeds"][2]["celsius"] is None
    assert data["comparison"] == {"groups": [], "incomplete": 1}
    status = hass.states.get(_entity(hass, entry, "sensor", "status"))
    assert status.attributes["last_feed"] == started.isoformat()
    assert status.attributes["last_measured_rise_mm"] == 42.5
    assert status.attributes["temperature"] == "in_range"
    assert status.attributes["recent_warnings"] == []

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    tracker = entry.runtime_data
    assert tracker.history_records("measurements")[feed]["rise_mm"] == 42.5
    await tracker.async_delete_history(
        "measurements", tracker.history_records("measurements")
    )
    updated = await _dashboard_command(client, "dashboard")
    assert "height_start_mm" not in updated["feeds"][1]
    assert "rating" not in updated["feeds"][1] and "manual_temperatures" not in updated
    await client.close()


async def test_fridge_schedule_bake_plan_and_dashboard_settings(
    hass,
    hass_ws_client,
    hass_read_only_access_token,
    freezer,
):
    """Fridge mode silences pantry warnings and the plan uses the saved quantities."""
    client = await hass_ws_client()
    readonly = await hass_ws_client(access_token=hass_read_only_access_token)
    start = _local_datetime(8)
    freezer.move_to(start)
    phone = async_mock_service(hass, "notify", _PHONE)
    hass.states.async_set(_PANTRY, "86", _TEMP_ATTRIBUTES)
    entry = await _setup(hass, temperature_sensor=_PANTRY, phone=_PHONE)
    status_id = _entity(hass, entry, "sensor", "status")
    data = await _dashboard_command(readonly, "dashboard")
    assert "settings" not in data
    await readonly.send_json_auto_id(
        {"type": f"{DOMAIN}/change", "action": "mode", "data": {"mode": "fridge"}}
    )
    assert (await readonly.receive_json())["success"] is False
    await readonly.close()
    await _dashboard_command(
        client,
        "settings",
        daily_feed_time="10:00:00",
        min_temperature=24,
        max_temperature=27,
        phone=_PHONE,
        temperature_sensor=_PANTRY,
    )
    await hass.async_block_till_done()
    await _dashboard_command(client, "change", action="mode", data={"mode": "fridge"})
    assert hass.states.get(status_id).attributes["temperature"] == "fridge_pause"

    mix = start + timedelta(days=2)
    await _dashboard_command(
        client,
        "change",
        action="plan",
        data={
            "mix_at": mix.isoformat(),
            "dough_grams": 150,
            "reserve_grams": 25,
            "parts": [1, 2, 2],
            "rise_hours": 8,
            "fridge_lead_hours": 12,
        },
    )
    plan = (await _dashboard_command(client, "dashboard"))["plan"]
    assert plan["amounts"] == [35, 70, 70]
    assert plan["feed_at"] == (mix - timedelta(hours=8)).isoformat()
    assert plan["take_out_at"] == (mix - timedelta(hours=20)).isoformat()
    await client.close()
    await _advance(hass, freezer, _local_datetime(10) + timedelta(days=6))
    assert not phone
    await _advance(hass, freezer, _local_datetime(10) + timedelta(days=7))
    assert len(phone) == 1
    await _advance(hass, freezer, _local_datetime(10) + timedelta(days=8))
    assert len(phone) == 1
    await entry.runtime_data.async_dashboard_action("mode", {"mode": "pantry"})
    assert not hass.states.get(status_id).attributes["temperature_warning"]
    assert hass.states.get(status_id).attributes["temperature"] == "warm"
