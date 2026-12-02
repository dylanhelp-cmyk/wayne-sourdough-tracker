"""Button for recording a feeding of Wayne."""

from homeassistant.components.button import ButtonEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import WayneConfigEntry
from .entity import WayneEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: WayneConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add Wayne's feeding button."""
    async_add_entities([WayneFeedButton(entry, "log_feeding")])


class WayneFeedButton(WayneEntity, ButtonEntity):
    """Record a feeding using Home Assistant's normal button action."""

    _attr_icon = "mdi:food-variant"

    async def async_press(self) -> None:
        """Log a feed and update Wayne's status."""
        await self.tracker.async_log_feed()
