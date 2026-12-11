"""Authenticated dashboard commands for Wayne."""

from math import isfinite
from typing import Any, cast

import probatio as vol
from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry

from .config_flow import validate_settings
from .const import (
    CONF_DAILY_FEED_TIME,
    CONF_MAX_TEMPERATURE,
    CONF_MIN_TEMPERATURE,
    CONF_PHONE,
    CONF_TEMPERATURE_SENSOR,
    DEFAULT_DAILY_FEED_TIME,
    DEFAULT_MAX_TEMPERATURE,
    DEFAULT_MIN_TEMPERATURE,
    DOMAIN,
)
from .runtime import WayneTracker

_GRAMS = vol.All(int, vol.Range(min=1, max=5000))
_PARTS = vol.All([_GRAMS], vol.Length(min=3, max=3))
_TEXT = vol.All(str, str.strip, vol.Length(min=1, max=60))


def _finite(value: float) -> float:
    if not isfinite(value):
        raise vol.Invalid("A finite value is required")
    return value


_NUMBER = vol.All(vol.Coerce(float), _finite)
_HEIGHT = vol.All(_NUMBER, vol.Range(min=0, max=2000), lambda value: round(value, 1))
_TEMPERATURE = vol.All(
    _NUMBER, vol.Range(min=-50, max=100), lambda value: round(value, 1)
)
_AMOUNTS = vol.All(
    [vol.All(_NUMBER, vol.Range(min=0.1, max=5000), lambda amount: round(amount, 1))],
    vol.Length(min=3, max=3),
)
_ACTIONS = {
    "log": vol.Schema(
        {
            vol.Required("amounts"): _AMOUNTS,
            vol.Optional("variant", default=""): vol.In(("", "a", "b")),
            vol.Optional("experiment", default=""): str,
        }
    ),
    "log_past": vol.Schema(
        {
            vol.Required("at"): str,
            vol.Optional("amounts"): _AMOUNTS,
            vol.Optional("celsius"): _TEMPERATURE,
        }
    ),
    "log_temperature": vol.Schema(
        {vol.Required("at"): str, vol.Required("celsius"): _TEMPERATURE}
    ),
    "rate": vol.Schema(
        {
            vol.Required("feed"): str,
            vol.Required("rating"): vol.In(("good", "average", "poor")),
        }
    ),
    "measure_rise": vol.Schema(
        {
            vol.Required("feed"): str,
            vol.Required("height_start_mm"): _HEIGHT,
            vol.Optional("height_finish_mm"): _HEIGHT,
        }
    ),
    "preset": vol.Schema({vol.Optional("amounts"): _AMOUNTS}),
    "mode": vol.Schema({vol.Required("mode"): vol.In(("pantry", "fridge"))}),
    "experiment_start": vol.Schema(
        {
            vol.Required("name"): _TEXT,
            vol.Required("a"): _TEXT,
            vol.Required("b"): _TEXT,
        }
    ),
    "experiment_finish": vol.Schema({vol.Required("experiment"): str}),
    "plan": vol.Schema(
        {
            vol.Required("mix_at"): str,
            vol.Required("dough_grams"): _GRAMS,
            vol.Required("reserve_grams"): vol.All(int, vol.Range(min=0, max=5000)),
            vol.Required("parts"): _PARTS,
            vol.Required("rise_hours"): vol.All(_NUMBER, vol.Range(min=1, max=48)),
            vol.Required("fridge_lead_hours"): vol.All(
                _NUMBER, vol.Range(min=0, max=72)
            ),
        }
    ),
    "plan_clear": vol.Schema({}),
}


@callback
def async_register(hass: HomeAssistant) -> None:
    """Register dashboard commands independently of the config entry lifecycle."""
    for handler in (_async_dashboard, _async_change, _async_settings):
        websocket_api.async_register_command(hass, handler)


@callback
def _entry(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    permission: str,
) -> ConfigEntry[WayneTracker]:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries or entries[0].state is not ConfigEntryState.LOADED:
        raise HomeAssistantError("The Wayne integration is unavailable.")
    entry = cast(ConfigEntry[WayneTracker], entries[0])
    status_id = entity_registry.async_get(hass).async_get_entity_id(
        "sensor", DOMAIN, f"{entry.entry_id}_status"
    )
    if not status_id or not connection.user.permissions.check_entity(
        status_id, permission
    ):
        raise Unauthorized(entity_id=status_id, permission=permission)
    return entry


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/dashboard"})
@websocket_api.async_response
async def _async_dashboard(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    entry = _entry(hass, connection, POLICY_READ)
    response = entry.runtime_data.dashboard_data()
    if connection.user.is_admin:
        config = entry.options or entry.data
        sensor_id = config.get(CONF_TEMPERATURE_SENSOR, "")
        phone = config.get(CONF_PHONE, "")
        phones = {
            service: service.removeprefix("mobile_app_").replace("_", " ")
            for service in sorted(hass.services.async_services().get("notify", {}))
            if service.startswith("mobile_app_")
        }
        sensors = {
            state.entity_id: state.name
            for state in hass.states.async_all("sensor")
            if state.attributes.get("device_class") == SensorDeviceClass.TEMPERATURE
            and state.entity_id
            != entity_registry.async_get(hass).async_get_entity_id(
                "sensor", DOMAIN, f"{entry.entry_id}_pantry_temperature"
            )
        }
        if sensor_id:
            sensors.setdefault(sensor_id, sensor_id)
        if phone:
            phones.setdefault(phone, phone)
        response["settings"] = {
            CONF_DAILY_FEED_TIME: config.get(
                CONF_DAILY_FEED_TIME, DEFAULT_DAILY_FEED_TIME
            ),
            CONF_TEMPERATURE_SENSOR: sensor_id,
            CONF_PHONE: phone,
            CONF_MIN_TEMPERATURE: config.get(
                CONF_MIN_TEMPERATURE, DEFAULT_MIN_TEMPERATURE
            ),
            CONF_MAX_TEMPERATURE: config.get(
                CONF_MAX_TEMPERATURE, DEFAULT_MAX_TEMPERATURE
            ),
            "sensors": sensors,
            "phones": phones,
        }
    connection.send_result(msg["id"], response)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/change",
        vol.Required("action"): vol.In(tuple(_ACTIONS)),
        vol.Optional("data", default=dict): dict,
    }
)
@websocket_api.async_response
async def _async_change(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    entry = _entry(hass, connection, POLICY_CONTROL)
    action = msg["action"]
    try:
        data = _ACTIONS[action](msg["data"])
    except vol.Invalid as exc:
        raise HomeAssistantError("Check the values entered and try again.") from exc
    tracker = entry.runtime_data
    if action == "log":
        await tracker.async_log_feed(
            data["amounts"], data["variant"], data["experiment"]
        )
    elif action == "log_past":
        await tracker.async_log_feed(
            data.get("amounts"), at=data["at"], temperature=data.get("celsius")
        )
    else:
        await tracker.async_dashboard_action(action, data)
    connection.send_result(msg["id"])


@websocket_api.require_admin
@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/settings",
        vol.Required(CONF_DAILY_FEED_TIME): str,
        vol.Optional(CONF_TEMPERATURE_SENSOR): cv.entity_id,
        vol.Required(CONF_PHONE): str,
        vol.Required(CONF_MIN_TEMPERATURE): vol.Coerce(float),
        vol.Required(CONF_MAX_TEMPERATURE): vol.Coerce(float),
    }
)
@websocket_api.async_response
async def _async_settings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    entry = _entry(hass, connection, POLICY_CONTROL)
    data = {key: value for key, value in msg.items() if key not in ("id", "type")}
    if validate_settings(hass, data):
        raise HomeAssistantError("Check the feed time, temperature limits, and sensor.")
    current = entry.options or entry.data
    phone = data[CONF_PHONE]
    if phone and (
        not phone.startswith("mobile_app_")
        or (
            phone != current.get(CONF_PHONE)
            and not hass.services.has_service("notify", phone)
        )
    ):
        raise HomeAssistantError("Select a registered Companion app phone.")
    hass.config_entries.async_update_entry(entry, options=data)
    connection.send_result(msg["id"])
