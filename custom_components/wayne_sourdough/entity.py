"""Entity defaults shared by the Wayne platforms."""

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity import Entity

from . import WayneConfigEntry
from .const import DEVICE_NAME, DOMAIN


class WayneEntity(Entity):
    """An entity belonging to the Wayne device."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, entry: WayneConfigEntry, key: str) -> None:
        """Set device metadata and attach to the shared tracker."""
        self.tracker = entry.runtime_data
        self._attr_unique_id = f"{entry.entry_id}_{key}"
        self._attr_translation_key = key
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=DEVICE_NAME,
            model="Sourdough starter",
            manufacturer="Wayne Sourdough Tracker",
            configuration_url=f"homeassistant://config/integrations/integration/{DOMAIN}",
        )

    async def async_added_to_hass(self) -> None:
        """Update Home Assistant when Wayne's state changes."""
        self.async_on_remove(self.tracker.async_subscribe(self.async_write_ha_state))
