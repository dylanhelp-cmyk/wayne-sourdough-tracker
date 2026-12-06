"""A local Home Assistant tracker for Wayne the sourdough starter."""

from pathlib import Path
from typing import Any

from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from . import websocket
from .const import ASSET_PATH, DOMAIN
from .runtime import WayneTracker

type WayneConfigEntry = ConfigEntry[WayneTracker]
_PLATFORMS = (Platform.SENSOR, Platform.BUTTON)


async def async_setup(hass: HomeAssistant, _config: dict[str, Any]) -> bool:
    """Serve the card and its artwork as same-origin dashboard resources."""
    static_path = Path(__file__).parent / "frontend"
    await hass.http.async_register_static_paths(
        [StaticPathConfig(ASSET_PATH, str(static_path), False)]
    )
    websocket.async_register(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: WayneConfigEntry) -> bool:
    """Restore Wayne and expose his entities."""
    tracker = WayneTracker(hass, entry)
    entry.runtime_data = tracker
    entry.async_on_unload(tracker.async_stop)
    await tracker.async_start(entry)
    entry.async_on_unload(entry.add_update_listener(tracker.async_configure))
    await hass.config_entries.async_forward_entry_setups(entry, _PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: WayneConfigEntry) -> bool:
    """Unload Wayne's entities."""
    return await hass.config_entries.async_unload_platforms(entry, _PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: WayneConfigEntry) -> None:
    """Discard stored feedings and warnings when the tracker is removed."""
    await Store(hass, 1, f"{DOMAIN}.{entry.entry_id}").async_remove()
