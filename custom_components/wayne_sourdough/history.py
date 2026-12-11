"""History management in Home Assistant's administrator options flow."""

from datetime import datetime
from typing import Any

import probatio as vol
from homeassistant import config_entries
from homeassistant.components.recorder import get_instance
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry, selector
from homeassistant.util import dt as dt_util

from .const import DOMAIN

_CATEGORIES = {
    "feeds": "Feedings",
    "ratings": "Archived rise ratings",
    "measurements": "Rise measurements",
    "manual_temperatures": "Archived manual pantry readings",
    "warnings": "Temperature warnings",
    "experiments": "Feeding experiments",
    "plan": "Saved bake plan",
    "preset": "Usual feed amounts",
}
_RECORDED = {
    ("sensor", "pantry_temperature"): "Pantry temperature",
    ("sensor", "status"): "Wayne’s status",
    ("button", "log_feeding"): "Log feeding button",
}


def _date(stamp: str) -> str:
    return dt_util.as_local(datetime.fromisoformat(stamp)).strftime(
        "%d %b %Y %H:%M:%S %Z"
    )


def _amounts(amounts: list[float]) -> str:
    return (
        " / ".join(f"{amount:g}" for amount in amounts) + " g starter / flour / water"
    )


def _record_label(kind: str, stamp: str, record: dict, experiments: dict) -> str:
    if kind == "preset":
        return f"{record['ratio']} · {_amounts(record['amounts'])}"
    if kind == "plan":
        stages = [f"Mix {_date(stamp)}", f"Feed {_date(record['feed_at'])}"]
        if record["take_out_at"]:
            stages.append(f"Remove from fridge {_date(record['take_out_at'])}")
        return " · ".join(
            [
                *stages,
                record["ratio"],
                _amounts(record["amounts"]),
                f"{record['dough_grams']:g} g for dough, {record['reserve_grams']:g} g to keep",
            ]
        )
    if kind == "warnings":
        side = "Too warm" if record["side"] == "warm" else "Too cool"
        return f"{_date(stamp)} · {side} · {record['celsius']:g} °C"
    if kind == "experiments":
        status = "Active" if record["active"] else "Complete"
        return f"{_date(stamp)} · {record['name']} · {record['a']} / {record['b']} · {status}"
    parts = [_date(stamp)]
    if amounts := record.get("amounts"):
        parts.extend([record["ratio"], _amounts(amounts)])
    if (temperature := record.get("celsius")) is not None:
        parts.append(f"{temperature:g} °C")
    if (experiment := experiments.get(record.get("experiment"))) and (
        variant := record.get("variant")
    ):
        parts.append(f"{experiment['name']} / {experiment[variant]}")
    if kind == "ratings" and (rating := record.get("rating")):
        parts.append(f"{rating.capitalize()} rise")
    if (start := record.get("height_start_mm")) is not None:
        if (finish := record.get("height_finish_mm")) is not None:
            parts.append(f"{start:g} → {finish:g} mm ({record['rise_mm']:+g} mm)")
        else:
            parts.append(f"Starting height {start:g} mm")
    if mode := record.get("mode"):
        parts.append(mode.capitalize())
    return " · ".join(parts)


def _select(
    choices: dict[str, str], *, multiple: bool = False
) -> selector.SelectSelector:
    return selector.SelectSelector(
        selector.SelectSelectorConfig(
            options=[
                selector.SelectOptionDict(value=value, label=label)
                for value, label in choices.items()
            ],
            mode=selector.SelectSelectorMode.DROPDOWN,
            multiple=multiple,
        )
    )


class WayneHistoryFlow(config_entries.OptionsFlow):
    """Review saved records and explicitly confirm any permanent removal."""

    _message = ""

    async def async_step_history(
        self, _: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Choose between Wayne's own records and Home Assistant Recorder."""
        if self.config_entry.state is not config_entries.ConfigEntryState.LOADED:
            return self.async_abort(reason="tracker_unavailable")
        return self.async_show_menu(
            step_id="history",
            menu_options=["history_category", "recorded_history", "settings"],
            description_placeholders={"message": self._message},
        )

    async def async_step_history_category(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Select a history category to browse."""
        if user_input is not None:
            self._kind = user_input["category"]
            return await self.async_step_history_records()
        tracker = self.config_entry.runtime_data
        choices = {
            key: label
            for key, label in _CATEGORIES.items()
            if key not in ("ratings", "manual_temperatures")
            or tracker.history_records(key)
        }
        return self.async_show_form(
            step_id="history_category",
            data_schema=vol.Schema(
                {vol.Required("category", default="feeds"): _select(choices)}
            ),
        )

    async def async_step_history_records(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Show every retained record in the selected category."""
        if self.config_entry.state is not config_entries.ConfigEntryState.LOADED:
            return self.async_abort(reason="tracker_unavailable")
        tracker = self.config_entry.runtime_data
        records = tracker.history_records(self._kind)
        title = _CATEGORIES[self._kind]
        if not records:
            return self.async_show_menu(
                step_id="history_empty",
                menu_options=["history_category", "history"],
                description_placeholders={"category": title},
            )
        errors = {}
        if user_input is not None:
            identifiers = user_input["records"]
            if identifiers and all(stamp in records for stamp in identifiers):
                self._selected = {stamp: records[stamp] for stamp in identifiers}
                return await self.async_step_confirm_history()
            errors["base"] = "invalid_selection"
        experiments = tracker.history_records("experiments")
        choices = {
            stamp: _record_label(self._kind, stamp, record, experiments)
            for stamp, record in records.items()
        }
        return self.async_show_form(
            step_id="history_records",
            data_schema=vol.Schema(
                {vol.Required("records", default=[]): _select(choices, multiple=True)}
            ),
            description_placeholders={"category": title, "count": str(len(choices))},
            errors=errors,
        )

    async def async_step_confirm_history(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Apply a deletion only after the confirmation box is checked."""
        errors = {}
        if user_input is not None:
            if user_input["confirm"]:
                if (
                    self.config_entry.state
                    is not config_entries.ConfigEntryState.LOADED
                ):
                    return self.async_abort(reason="tracker_unavailable")
                try:
                    await self.config_entry.runtime_data.async_delete_history(
                        self._kind, self._selected
                    )
                except HomeAssistantError:
                    self._message = (
                        "Wayne’s history changed. Please review your selection again."
                    )
                else:
                    self._message = f"Deleted {len(self._selected)} selected record(s)."
                return await self.async_step_history()
            errors["confirm"] = "confirmation_required"
        return self.async_show_form(
            step_id="confirm_history",
            data_schema=vol.Schema(
                {vol.Required("confirm", default=False): selector.BooleanSelector()}
            ),
            description_placeholders={
                "count": str(len(self._selected)),
                "category": _CATEGORIES[self._kind],
            },
            errors=errors,
        )

    def _recorded_entities(self) -> dict[str, str]:
        registry = entity_registry.async_get(self.hass)
        return {
            entity_id: name
            for (platform, key), name in _RECORDED.items()
            if (
                entity_id := registry.async_get_entity_id(
                    platform, DOMAIN, f"{self.config_entry.entry_id}_{key}"
                )
            )
        }

    async def async_step_recorded_history(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Open native history and let the admin scope a Recorder cleanup."""
        entities = self._recorded_entities()
        if not entities or not self.hass.services.has_service(
            "recorder", "purge_entities"
        ):
            return self.async_abort(reason="recorder_unavailable")
        errors = {}
        if user_input is not None:
            chosen = user_input["entities"]
            if chosen and all(entity in entities for entity in chosen):
                self._recorded_selection = (
                    list(dict.fromkeys(chosen)),
                    int(user_input["keep_days"]),
                    user_input["statistics"],
                )
                return await self.async_step_confirm_recorded()
            errors["base"] = "invalid_selection"
        links = " · ".join(
            f"[{name}](/history?entity_id={entity})"
            for entity, name in entities.items()
        )
        return self.async_show_form(
            step_id="recorded_history",
            data_schema=vol.Schema(
                {
                    vol.Required("entities", default=[]): _select(
                        entities, multiple=True
                    ),
                    vol.Required("keep_days", default=0): selector.NumberSelector(
                        selector.NumberSelectorConfig(
                            min=0,
                            max=36500,
                            step=1,
                            mode=selector.NumberSelectorMode.BOX,
                        )
                    ),
                    vol.Required(
                        "statistics", default=False
                    ): selector.BooleanSelector(),
                }
            ),
            description_placeholders={"links": links},
            errors=errors,
        )

    async def async_step_confirm_recorded(
        self, user_input: dict[str, Any] | None = None
    ) -> config_entries.ConfigFlowResult:
        """Queue deletion for the selected Wayne-owned entities only."""
        chosen, keep_days, statistics = self._recorded_selection
        entities = self._recorded_entities()
        if not all(
            entity in entities for entity in chosen
        ) or not self.hass.services.has_service("recorder", "purge_entities"):
            return self.async_abort(reason="recorder_unavailable")
        errors = {}
        if user_input is not None:
            if user_input["confirm"]:
                await self.hass.services.async_call(
                    "recorder",
                    "purge_entities",
                    {"entity_id": chosen, "keep_days": keep_days},
                    blocking=True,
                )
                if statistics:
                    get_instance(self.hass).async_clear_statistics(chosen)
                self._message = "Home Assistant queued the requested Recorder cleanup. History may take a moment to refresh."
                return await self.async_step_history()
            errors["confirm"] = "confirmation_required"
        return self.async_show_form(
            step_id="confirm_recorded",
            data_schema=vol.Schema(
                {vol.Required("confirm", default=False): selector.BooleanSelector()}
            ),
            description_placeholders={
                "entities": ", ".join(entities[entity] for entity in chosen),
                "days": str(keep_days),
                "statistics": " All stored statistics for the selected entities will also be deleted."
                if statistics
                else "",
            },
            errors=errors,
        )
