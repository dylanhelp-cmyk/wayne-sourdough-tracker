"""Track Wayne's feeding schedule and pantry conditions."""

import logging
from asyncio import Lock, timeout
from collections.abc import Callable
from datetime import datetime, time, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT
from homeassistant.core import Event, HomeAssistant, State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import (
    async_track_state_change_event,
    async_track_time_change,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    CONF_DAILY_FEED_TIME,
    CONF_MAX_TEMPERATURE,
    CONF_MIN_TEMPERATURE,
    CONF_PHONE,
    CONF_TEMPERATURE_SENSOR,
    DASHBOARD_PATH,
    DEFAULT_DAILY_FEED_TIME,
    DEFAULT_MAX_TEMPERATURE,
    DEFAULT_MIN_TEMPERATURE,
    DOMAIN,
)
from .model import (
    FeedingSchedule,
    build_plan,
    celsius,
    compare_rises,
    feed_ratio,
    feeding_schedule,
    fridge_schedule,
    temperature_side,
)

_LOGGER = logging.getLogger(__name__)
_WARNING_AFTER = timedelta(hours=1)
_RETRY_AFTER = timedelta(minutes=5)
_MAX_FEEDS = 1024
_MAX_WARNINGS = 100
_MAX_MANUAL_TEMPERATURES = 1024


def _past_time(value: str, now: datetime) -> datetime:
    """Interpret a past entry in Home Assistant local time and store it in UTC."""
    try:
        at = datetime.fromisoformat(value)
        if at.tzinfo is None:
            local = at.replace(tzinfo=dt_util.DEFAULT_TIME_ZONE)
            at = dt_util.as_utc(local)
            if dt_util.as_local(at).replace(tzinfo=None) != local.replace(tzinfo=None):
                raise ValueError
        else:
            at = dt_util.as_utc(at)
    except (ValueError, OverflowError) as exc:
        raise HomeAssistantError(
            "Choose a valid date and time in Home Assistant's timezone."
        ) from exc
    if at > now:
        raise HomeAssistantError("Choose a time that has already passed.")
    return at


class WayneTracker:
    """Keep disk changes, state transitions, and notifications serialized."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        """Initialize tracker state."""
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(
            hass, 1, f"{DOMAIN}.{entry.entry_id}", atomic_writes=True
        )
        self._saved: dict[str, Any] = {}
        self._lock = Lock()
        self._watchers: set[Callable[[], None]] = set()
        self._untrack_sensor: Callable[[], None] | None = None
        self._untrack_clock: Callable[[], None] | None = None
        self._untrack_feed_time: Callable[[], None] | None = None
        self._closed = False
        self._monitor: tuple[str | None, float, float] = (
            None,
            DEFAULT_MIN_TEMPERATURE,
            DEFAULT_MAX_TEMPERATURE,
        )
        self._feed_time = time.fromisoformat(DEFAULT_DAILY_FEED_TIME)
        self._phone = ""
        self._config_revision = 0
        self._outside_since: datetime | None = None
        self._retry_at: dict[str, datetime] = {}
        self.temperature: float | None = None
        self.temperature_state = "unassigned"
        self.mood = "neutral"
        self.status: dict[str, Any] = {}

    async def async_start(self, entry: ConfigEntry) -> None:
        """Load saved history and start listening for readings and time changes."""
        saved = await self._store.async_load()
        if saved is None:
            await self._async_save(
                started=dt_util.utcnow().isoformat(),
                feeds=[],
                warnings=[],
                active_warning=None,
                reminder_day=None,
            )
        else:
            self._saved = saved
        await self.async_configure(self.hass, entry)
        self._untrack_clock = async_track_time_change(
            self.hass, self._async_tick, second=0
        )

    async def async_configure(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        """Apply options without restarting the pantry monitoring timer."""
        options = entry.options or entry.data
        feed_time = time.fromisoformat(
            options.get(CONF_DAILY_FEED_TIME, DEFAULT_DAILY_FEED_TIME)
        )
        sensor = options.get(CONF_TEMPERATURE_SENSOR)
        monitor = (
            sensor,
            options.get(CONF_MIN_TEMPERATURE, DEFAULT_MIN_TEMPERATURE),
            options.get(CONF_MAX_TEMPERATURE, DEFAULT_MAX_TEMPERATURE),
        )
        async with self._lock:
            if self._closed:
                return
            phone = options.get(CONF_PHONE, "")
            if self._phone != phone:
                self._retry_at.clear()
            self._phone = phone
            self._config_revision += 1
            if self._untrack_feed_time:
                self._untrack_feed_time()
                self._untrack_feed_time = None
            self._feed_time = feed_time
            if feed_time.second:
                self._untrack_feed_time = async_track_time_change(
                    hass,
                    self._async_tick,
                    hour=feed_time.hour,
                    minute=feed_time.minute,
                    second=feed_time.second,
                )
            now = dt_util.utcnow()
            if monitor != self._monitor or self._untrack_clock is None:
                if self._untrack_sensor:
                    self._untrack_sensor()
                    self._untrack_sensor = None
                self._monitor = monitor
                self._outside_since = None
                self.temperature_state = "unavailable" if sensor else "unassigned"
                if sensor:
                    self._untrack_sensor = async_track_state_change_event(
                        hass, [sensor], self._async_temperature_changed
                    )
                await self._async_read_temperature(
                    hass.states.get(sensor) if sensor else None, now
                )
            await self._async_update(now)

    @callback
    def async_stop(self) -> None:
        """Stop timers and listeners before unloading."""
        self._closed = True
        for listener in (
            self._untrack_clock,
            self._untrack_feed_time,
            self._untrack_sensor,
        ):
            if listener:
                listener()

    @callback
    def async_subscribe(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Push updates to the entities."""
        self._watchers.add(listener)
        return lambda: self._watchers.discard(listener)

    async def async_log_feed(
        self,
        amounts: list[int | float] | None = None,
        variant: str = "",
        expected_experiment: str = "",
        *,
        at: str | None = None,
        temperature: float | None = None,
    ) -> None:
        """Save a new feeding before acknowledging the button press."""
        async with self._lock:
            self._require_open()
            now = dt_util.utcnow()
            feeds = self._saved["feeds"]
            measured_at = now if at is None else _past_time(at, now)
            if (
                at is None
                and feeds
                and now - datetime.fromisoformat(feeds[-1]) < timedelta(seconds=15)
            ):
                return
            if at is not None:
                minute = measured_at.replace(second=0, microsecond=0)
                if any(
                    datetime.fromisoformat(stamp).replace(second=0, microsecond=0)
                    == minute
                    for stamp in feeds
                ):
                    raise HomeAssistantError(
                        "Wayne already has a feeding recorded at that time."
                    )
            experiment = self._saved.get("active_experiment")
            if variant and (not experiment or experiment != expected_experiment):
                raise HomeAssistantError(
                    "The active experiment changed. Please try again."
                )
            selected = (
                amounts if at is not None else amounts or self._saved.get("preset")
            )
            timestamp = measured_at.isoformat()
            details = {
                "amounts": selected,
                "ratio": feed_ratio(selected) if selected else None,
                "celsius": temperature
                if at is not None
                else (
                    round(self.temperature, 1)
                    if self.temperature is not None and not self.in_fridge
                    else None
                ),
            }
            if at is None:
                details["mode"] = "fridge" if self.in_fridge else "pantry"
            if variant:
                details.update(experiment=experiment, variant=variant)
            recent = sorted([*feeds, timestamp])[-_MAX_FEEDS:]
            if timestamp not in recent:
                raise HomeAssistantError(
                    "That date is older than Wayne's retained feeding history."
                )
            kept = set(recent)
            previous = {
                key: value
                for key, value in self._saved.get("feed_details", {}).items()
                if key in kept
            }
            await self._async_save_dashboard(
                feeds=recent, feed_details={**previous, timestamp: details}
            )
            self._publish(now)

    @property
    def in_fridge(self) -> bool:
        """Return whether the starter is stored in the fridge."""
        return bool(self._saved.get("fridge_since"))

    def _feed_records(self) -> dict[str, dict]:
        details = self._saved.get("feed_details", {})
        records = {}
        for stamp in reversed(self._saved["feeds"]):
            record = {"time": stamp, **details.get(stamp, {})}
            if (finish := record.get("height_finish_mm")) is not None:
                record["rise_mm"] = round(finish - record["height_start_mm"], 1)
            records[stamp] = record
        return records

    @callback
    def dashboard_data(self) -> dict:
        """Return the full dashboard data outside the recorder state."""
        preset = self._saved.get("preset")
        records = list(self._feed_records().values())
        return {
            "feeds": records,
            "manual_temperatures": list(
                self.history_records("manual_temperatures").values()
            ),
            "comparison": compare_rises(records),
            "preset": preset,
            "preset_ratio": feed_ratio(preset) if preset else None,
            "experiments": self._saved.get("experiments", {}),
            "active_experiment": self._saved.get("active_experiment"),
            "plan": self._saved.get("plan"),
            "mode": "fridge" if self.in_fridge else "pantry",
        }

    @callback
    def history_records(self, kind: str) -> dict[str, dict]:
        """Return retained records with stable identifiers for the options flow."""
        if kind == "feeds":
            return self._feed_records()
        if kind == "ratings":
            return {
                stamp: record
                for stamp, record in self._feed_records().items()
                if record.get("rating")
            }
        if kind == "measurements":
            return {
                stamp: record
                for stamp, record in self._feed_records().items()
                if "height_start_mm" in record
            }
        if kind == "manual_temperatures":
            temperatures = self._saved.get("manual_temperatures", {})
            return {
                stamp: {"time": stamp, "celsius": temperatures[stamp]}
                for stamp in sorted(temperatures, reverse=True)
            }
        if kind == "warnings":
            return {entry["time"]: entry for entry in reversed(self._saved["warnings"])}
        if kind == "experiments":
            active = self._saved.get("active_experiment")
            return {
                stamp: {**entry, "active": stamp == active}
                for stamp, entry in reversed(self._saved.get("experiments", {}).items())
            }
        if kind == "plan" and (plan := self._saved.get("plan")):
            return {plan["mix_at"]: plan}
        if kind == "preset" and (amounts := self._saved.get("preset")):
            return {"preset": {"amounts": amounts, "ratio": feed_ratio(amounts)}}
        return {}

    async def async_delete_history(self, kind: str, selected: dict[str, dict]) -> None:
        """Delete only the reviewed records, then refresh Wayne's live summary."""
        async with self._lock:
            self._require_open()
            current = self.history_records(kind)
            if not selected or any(
                current.get(key) != value for key, value in selected.items()
            ):
                raise HomeAssistantError(
                    "Wayne’s history changed. Review your selection again."
                )
            details = self._saved.get("feed_details", {})
            if kind == "feeds":
                changes = {
                    "feeds": [
                        stamp for stamp in self._saved["feeds"] if stamp not in selected
                    ],
                    "feed_details": {
                        stamp: value
                        for stamp, value in details.items()
                        if stamp not in selected
                    },
                }
            elif kind in ("ratings", "measurements"):
                remove = (
                    ("rating",)
                    if kind == "ratings"
                    else ("height_start_mm", "height_finish_mm")
                )
                remaining = dict(details)
                for stamp in selected:
                    remaining[stamp] = {
                        key: val
                        for key, val in details[stamp].items()
                        if key not in remove
                    }
                changes = {"feed_details": remaining}
            elif kind == "manual_temperatures":
                changes = {
                    "manual_temperatures": {
                        stamp: value
                        for stamp, value in self._saved[kind].items()
                        if stamp not in selected
                    }
                }
            elif kind == "warnings":
                changes = {
                    "warnings": [
                        entry
                        for entry in self._saved["warnings"]
                        if entry["time"] not in selected
                    ]
                }
            elif kind == "experiments":
                changes = {
                    "experiments": {
                        stamp: value
                        for stamp, value in self._saved["experiments"].items()
                        if stamp not in selected
                    },
                    "feed_details": {
                        stamp: {
                            key: val
                            for key, val in value.items()
                            if key not in ("experiment", "variant")
                        }
                        if value.get("experiment") in selected
                        else value
                        for stamp, value in details.items()
                    },
                }
                if self._saved.get("active_experiment") in selected:
                    changes["active_experiment"] = None
            else:
                changes = {kind: None}
            await self._async_save_dashboard(**changes)
            self._publish(dt_util.utcnow())

    async def async_dashboard_action(self, action: str, data: dict) -> None:
        """Apply a validated dashboard change and publish its result."""
        async with self._lock:
            self._require_open()
            now = dt_util.utcnow()
            changes = {}
            if action in ("rate", "measure_rise"):
                stamp = data["feed"]
                if stamp not in self._saved["feeds"]:
                    raise HomeAssistantError(
                        "That feed is no longer in Wayne’s history."
                    )
                details = self._saved.get("feed_details", {})
                updated = dict(details.get(stamp, {}))
                if action == "rate":
                    updated["rating"] = data["rating"]
                else:
                    updated["height_start_mm"] = data["height_start_mm"]
                    updated["height_finish_mm"] = data.get("height_finish_mm")
                changes["feed_details"] = {
                    **details,
                    stamp: updated,
                }
            elif action == "log_temperature":
                stamp = _past_time(data["at"], now).isoformat()
                temperatures = {
                    **self._saved.get("manual_temperatures", {}),
                    stamp: data["celsius"],
                }
                retained = sorted(temperatures)[-_MAX_MANUAL_TEMPERATURES:]
                if stamp not in retained:
                    raise HomeAssistantError(
                        "That date is older than Wayne's retained temperature notes."
                    )
                changes["manual_temperatures"] = {
                    key: temperatures[key] for key in retained
                }
            elif action == "preset":
                changes["preset"] = data.get("amounts")
            elif action == "mode":
                if self.in_fridge == (data["mode"] == "fridge"):
                    return
                changes.update(
                    fridge_since=now.isoformat() if data["mode"] == "fridge" else None,
                    fridge_reminder=None,
                    active_warning=None,
                )
            elif action == "experiment_start":
                if self._saved.get("active_experiment"):
                    raise HomeAssistantError("Finish the active experiment first.")
                if data["a"].casefold() == data["b"].casefold():
                    raise HomeAssistantError("Give the two versions different names.")
                experiments = self._saved.get("experiments", {})
                changes["experiments"] = {**experiments, now.isoformat(): data}
                changes["active_experiment"] = now.isoformat()
            elif action == "experiment_finish":
                if data["experiment"] != self._saved.get("active_experiment"):
                    raise HomeAssistantError(
                        "The active experiment has already changed."
                    )
                changes["active_experiment"] = None
            elif action == "plan":
                try:
                    mix_at = datetime.fromisoformat(data["mix_at"])
                except ValueError as exc:
                    raise HomeAssistantError(
                        "Choose a valid time to mix the dough."
                    ) from exc
                if mix_at.tzinfo is None:
                    mix_at = mix_at.replace(tzinfo=dt_util.DEFAULT_TIME_ZONE)
                mix_at = dt_util.as_utc(mix_at)
                if mix_at <= now:
                    raise HomeAssistantError("Choose a future time to mix the dough.")
                changes["plan"] = build_plan(
                    mix_at,
                    data["dough_grams"],
                    data["reserve_grams"],
                    data["parts"],
                    data["rise_hours"],
                    data["fridge_lead_hours"],
                    self.in_fridge,
                )
            elif action == "plan_clear":
                changes["plan"] = None
            await self._async_save_dashboard(**changes)
            if action == "mode":
                self._outside_since = (
                    now
                    if not self.in_fridge and self.temperature_state in ("cool", "warm")
                    else None
                )
                self._retry_at.pop("temperature", None)
            self._publish(now)

    def _require_open(self) -> None:
        if self._closed:
            raise HomeAssistantError("Wayne is reloading. Try again in a moment.")

    async def _async_save_dashboard(self, **changes: Any) -> None:
        await self._async_save(
            **changes, dashboard_revision=self._saved.get("dashboard_revision", 0) + 1
        )

    async def _async_save(self, **changes: Any) -> None:
        data = {**self._saved, **changes}
        await self._store.async_save(data)
        self._saved = data

    async def _async_tick(self, _now: datetime) -> None:
        async with self._lock:
            if not self._closed:
                await self._async_update(dt_util.utcnow())

    async def _async_temperature_changed(self, event: Event) -> None:
        async with self._lock:
            if self._closed or event.data["entity_id"] != self._monitor[0]:
                return
            await self._async_read_temperature(
                event.data["new_state"], event.time_fired
            )
            await self._async_update(dt_util.utcnow())

    async def _async_read_temperature(self, state: State | None, now: datetime) -> None:
        sensor, minimum, maximum = self._monitor
        reading = (
            celsius(state.state, state.attributes.get(ATTR_UNIT_OF_MEASUREMENT))
            if state
            else None
        )
        self.temperature = reading
        if reading is None:
            self.temperature_state = "unavailable" if sensor else "unassigned"
            self._outside_since = None
        else:
            side = temperature_side(reading, minimum, maximum)
            if self.temperature_state != side:
                self._outside_since = (
                    now if not self.in_fridge and side in ("cool", "warm") else None
                )
            self.temperature_state = side

        if active := self._saved["active_warning"]:
            new_measurement = (
                reading is not None and self.temperature_state != active["side"]
            )
            if new_measurement or active["monitor"] != list(self._monitor):
                await self._async_save(active_warning=None)
                self._retry_at.pop("temperature", None)

    def _schedule(self, now: datetime) -> FeedingSchedule:
        feeds = self._saved["feeds"]
        last_feed = datetime.fromisoformat(feeds[-1]) if feeds else None
        if self.in_fridge:
            schedule, _ = fridge_schedule(
                now,
                self._feed_time,
                datetime.fromisoformat(self._saved["fridge_since"]),
                last_feed,
                dt_util.DEFAULT_TIME_ZONE,
            )
            return schedule
        return feeding_schedule(
            now,
            self._feed_time,
            datetime.fromisoformat(self._saved["started"]),
            last_feed,
            dt_util.DEFAULT_TIME_ZONE,
        )

    async def _async_update(self, now: datetime) -> None:
        active = self._saved["active_warning"]
        if (
            not self.in_fridge
            and not active
            and self.temperature is not None
            and self._outside_since
            and now - self._outside_since >= _WARNING_AFTER
        ):
            warning = {
                "time": now.isoformat(),
                "side": self.temperature_state,
                "celsius": round(self.temperature, 1),
            }
            active = {**warning, "monitor": list(self._monitor), "notified": False}
            await self._async_save(
                active_warning=active,
                warnings=[*self._saved["warnings"], warning][-_MAX_WARNINGS:],
            )
        self._publish(now)

        today = dt_util.as_local(now).date().isoformat()
        reminder = {}
        if self.in_fridge:
            feeds = self._saved["feeds"]
            _, period = fridge_schedule(
                now,
                self._feed_time,
                datetime.fromisoformat(self._saved["fridge_since"]),
                datetime.fromisoformat(feeds[-1]) if feeds else None,
                dt_util.DEFAULT_TIME_ZONE,
            )
            if period != self._saved.get("fridge_reminder"):
                reminder["fridge_reminder"] = period
        if (
            self._schedule(now).remind_today
            and self._saved["reminder_day"] != today
            and (not self.in_fridge or reminder)
            and await self._async_notify(
                "feeding",
                now,
                "Time to feed Wayne",
                "Tap to check on Wayne and log his feed.",
            )
        ):
            await self._async_save(reminder_day=today, **reminder)
        if active and not active["notified"] and self._temperature_warning:
            label = "too warm" if active["side"] == "warm" else "too cool"
            if await self._async_notify(
                "temperature",
                now,
                f"Wayne’s pantry is {label}",
                f"The pantry was outside the target range for an hour ({active['celsius']:g} °C).",
            ):
                await self._async_save(active_warning={**active, "notified": True})

    @property
    def _temperature_warning(self) -> bool:
        return bool(
            not self.in_fridge
            and self._saved["active_warning"]
            and self.temperature_state in ("cool", "warm")
        )

    @property
    def _phone_ready(self) -> bool:
        return bool(
            self._phone and self.hass.services.has_service("notify", self._phone)
        )

    async def _async_notify(
        self, kind: str, now: datetime, title: str, message: str
    ) -> bool:
        if not self._phone_ready or now < self._retry_at.get(kind, now):
            return False
        self._retry_at[kind] = now + _RETRY_AFTER
        try:
            async with timeout(15):
                await self.hass.services.async_call(
                    "notify",
                    self._phone,
                    {
                        "title": title,
                        "message": message,
                        "data": {
                            "url": DASHBOARD_PATH,
                            "clickAction": DASHBOARD_PATH,
                            "tag": f"{DOMAIN}_{kind}",
                        },
                    },
                    blocking=True,
                )
        except (HomeAssistantError, TimeoutError):
            _LOGGER.warning(
                "Could not send Wayne's %s notification", kind, exc_info=True
            )
            return False
        self._retry_at.pop(kind, None)
        return True

    @callback
    def _publish(self, now: datetime) -> None:
        schedule = self._schedule(now)
        feeds = self._saved["feeds"]
        alarming = self._temperature_warning
        if schedule.state == "overdue" or alarming:
            self.mood = "angry"
        elif schedule.state == "on_track" and (
            self.in_fridge or self.temperature_state == "in_range"
        ):
            self.mood = "happy"
        else:
            self.mood = "neutral"
        details = self._saved.get("feed_details", {})
        latest = details.get(feeds[-1], {}) if feeds else {}
        latest_rating = next(
            (
                (stamp, details[stamp]["rating"])
                for stamp in reversed(feeds)
                if details.get(stamp, {}).get("rating")
            ),
            None,
        )
        measured = next(
            (
                (stamp, details[stamp])
                for stamp in reversed(feeds)
                if details.get(stamp, {}).get("height_finish_mm") is not None
            ),
            None,
        )
        self.status = {
            "feeding": schedule.state,
            "temperature": "fridge_pause" if self.in_fridge else self.temperature_state,
            "temperature_warning": alarming,
            "minimum_celsius": self._monitor[1],
            "maximum_celsius": self._monitor[2],
            "last_feed": feeds[-1] if feeds else None,
            "next_feed": schedule.next_feed.isoformat(),
            "recent_feedings": list(reversed(feeds[-20:])),
            "recent_warnings": list(reversed(self._saved["warnings"][-10:])),
            "notifications": "ready" if self._phone_ready else "pending",
            "mode": "fridge" if self.in_fridge else "pantry",
            "last_ratio": latest.get("ratio"),
            "last_rise": latest_rating[1] if latest_rating else None,
            "last_rise_feed": latest_rating[0] if latest_rating else None,
            "last_measured_rise_feed": measured[0] if measured else None,
            "last_measured_rise_mm": round(
                measured[1]["height_finish_mm"] - measured[1]["height_start_mm"], 1
            )
            if measured
            else None,
            "dashboard_revision": self._saved.get("dashboard_revision", 0),
            "config_revision": self._config_revision,
            "has_bake_plan": bool(self._saved.get("plan")),
        }
        for listener in self._watchers:
            listener()
