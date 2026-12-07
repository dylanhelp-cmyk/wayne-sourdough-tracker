"""Home Assistant setup and options for Wayne."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import time
from math import isfinite
from typing import Any

import probatio as vol
from homeassistant import config_entries
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry, selector

from .const import (
    CONF_DAILY_FEED_TIME,
    CONF_MAX_TEMPERATURE,
    CONF_MIN_TEMPERATURE,
    CONF_PHONE,
    CONF_TEMPERATURE_SENSOR,
    DEFAULT_DAILY_FEED_TIME,
    DEFAULT_MAX_TEMPERATURE,
    DEFAULT_MIN_TEMPERATURE,
    DEVICE_NAME,
    DOMAIN,
)
from .history import WayneHistoryFlow


def _schema(hass: HomeAssistant, current: Mapping[str, Any]) -> vol.Schema:
    phone_actions = [selector.SelectOptionDict(value="", label="No phone selected")]
    services = hass.services.async_services().get("notify", {})
    for service in sorted(services):
        if service.startswith("mobile_app_"):
            label = service.removeprefix("mobile_app_").replace("_", " ").title()
            phone_actions.append(selector.SelectOptionDict(value=service, label=label))
    phone = current.get(CONF_PHONE, "")
    if phone and phone not in services:
        phone_actions.append(
            selector.SelectOptionDict(value=phone, label=f"{phone} (unavailable)")
        )

    temperature_sensor = current.get(CONF_TEMPERATURE_SENSOR)
    suggested = {"suggested_value": temperature_sensor} if temperature_sensor else None
    return vol.Schema(
        {
            vol.Required(
                CONF_DAILY_FEED_TIME,
                default=current.get(CONF_DAILY_FEED_TIME, DEFAULT_DAILY_FEED_TIME),
            ): selector.TimeSelector(),
            vol.Optional(CONF_TEMPERATURE_SENSOR, description=suggested): (
                selector.EntitySelector(
                    selector.EntitySelectorConfig(
                        domain="sensor", device_class=SensorDeviceClass.TEMPERATURE
                    )
                )
            ),
            vol.Required(
                CONF_MIN_TEMPERATURE,
                default=current.get(CONF_MIN_TEMPERATURE, DEFAULT_MIN_TEMPERATURE),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    mode=selector.NumberSelectorMode.BOX,
                    unit_of_measurement="°C",
                    step="any",
                )
            ),
            vol.Required(
                CONF_MAX_TEMPERATURE,
                default=current.get(CONF_MAX_TEMPERATURE, DEFAULT_MAX_TEMPERATURE),
            ): selector.NumberSelector(
                selector.NumberSelectorConfig(
                    mode=selector.NumberSelectorMode.BOX,
                    unit_of_measurement="°C",
                    step="any",
                )
            ),
            vol.Required(CONF_PHONE, default=phone): selector.SelectSelector(
                selector.SelectSelectorConfig(options=phone_actions)
            ),
        }
    )


def validate_settings(hass: HomeAssistant, data: dict[str, Any]) -> dict[str, str]:
    """Check settings from the config flow and the dashboard."""
    errors = {}
    try:
        feed_time = time.fromisoformat(data[CONF_DAILY_FEED_TIME])
        if feed_time.tzinfo is not None:
            raise ValueError
    except ValueError:
        errors[CONF_DAILY_FEED_TIME] = "invalid_time"
    minimum = data[CONF_MIN_TEMPERATURE]
    maximum = data[CONF_MAX_TEMPERATURE]
    if not (isfinite(minimum) and isfinite(maximum) and minimum < maximum):
        errors[CONF_MAX_TEMPERATURE] = "invalid_range"
    if entity_id := data.get(CONF_TEMPERATURE_SENSOR):
        state = hass.states.get(entity_id)
        registered = entity_registry.async_get(hass).async_get(entity_id)
        if (registered and registered.platform == DOMAIN) or (
            state
            and state.attributes.get("device_class") != SensorDeviceClass.TEMPERATURE
        ):
            errors[CONF_TEMPERATURE_SENSOR] = "invalid_sensor"
    return errors


class WayneConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Create a tracker without requiring a device."""

    @staticmethod
    @callback
    def async_get_options_flow(
        config_entry: config_entries.ConfigEntry,
    ) -> WayneOptionsFlow:
        """Expose tracker settings from Devices & services."""
        return WayneOptionsFlow()

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Set up Wayne."""
        errors = {}
        if user_input is not None:
            errors = validate_settings(self.hass, user_input)
            if not errors:
                return self.async_create_entry(title=DEVICE_NAME, data=user_input)
        return self.async_show_form(
            step_id="user",
            data_schema=_schema(self.hass, user_input or {}),
            errors=errors,
        )


class WayneOptionsFlow(WayneHistoryFlow):
    """Update settings while the tracker is running."""

    async def async_step_init(
        self, _: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Open Wayne's settings menu."""
        return self.async_show_menu(step_id="init", menu_options=["settings", "history"])

    async def async_step_settings(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Edit the feeding and notification settings."""
        errors = {}
        if user_input is not None:
            errors = validate_settings(self.hass, user_input)
            if not errors:
                return self.async_create_entry(title="", data=user_input)
        current = self.config_entry.options or self.config_entry.data
        return self.async_show_form(
            step_id="settings",
            data_schema=_schema(self.hass, user_input or current),
            errors=errors,
        )
