"""Status and tracked pantry temperature exposed as Home Assistant sensors."""

from typing import Any, ClassVar

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.const import UnitOfTemperature
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import WayneConfigEntry
from .entity import WayneEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: WayneConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add Wayne's status and temperature."""
    async_add_entities(
        [WayneStatus(entry, "status"), WayneTemperature(entry, "pantry_temperature")]
    )


class WayneStatus(WayneEntity, SensorEntity):
    """Summarize Wayne's care status and dashboard history."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options: ClassVar[list[str]] = ["happy", "neutral", "angry"]
    _attr_icon = "mdi:bread-slice-outline"

    @property
    def native_value(self) -> str:
        """Return the current mascot expression."""
        return self.tracker.mood

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return the care details used by both dashboard modes."""
        return self.tracker.status


class WayneTemperature(WayneEntity, SensorEntity):
    """Expose a stable, recorder-compatible entity for the assigned probe."""

    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_suggested_display_precision = 1

    @property
    def available(self) -> bool:
        """Leave a gap in history when no temperature could be read."""
        return self.tracker.temperature is not None

    @property
    def native_value(self) -> float | None:
        """Return the pantry temperature in Celsius."""
        return self.tracker.temperature
