"""Feeding and temperature rules that do not depend on Home Assistant."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from math import isfinite
from zoneinfo import ZoneInfo


@dataclass(frozen=True)
class FeedingSchedule:
    """What is due now and when the next daily check happens."""

    state: str
    next_feed: datetime
    remind_today: bool


def feeding_schedule(
    now: datetime,
    feed_time: time,
    started: datetime,
    last_feed: datetime | None,
    timezone: ZoneInfo,
) -> FeedingSchedule:
    """Use calendar days in the HA timezone, even across DST changes."""
    local_now = now.astimezone(timezone)
    today = local_now.date()
    yesterday = today - timedelta(days=1)
    started_day = started.astimezone(timezone).date()
    fed_day = last_feed.astimezone(timezone).date() if last_feed else date.min
    today_feed = datetime.combine(today, feed_time, timezone)
    past_due = now.timestamp() >= today_feed.timestamp()
    fed_today = fed_day == today
    next_feed = today_feed
    if fed_today or past_due:
        next_feed = datetime.combine(today + timedelta(days=1), feed_time, timezone)

    if fed_today:
        state = "on_track"
    elif started_day <= yesterday and fed_day < yesterday:
        state = "overdue"
    elif past_due:
        state = "due"
    elif last_feed is None:
        state = "first_feed"
    else:
        state = "on_track"
    return FeedingSchedule(state, next_feed, past_due and not fed_today)


def celsius(value: str, unit: str | None) -> float | None:
    """Normalize supported HA temperature readings to degrees Celsius."""
    try:
        reading = float(value)
    except (TypeError, ValueError):
        return None
    if not isfinite(reading):
        return None
    if unit == "°C":
        return reading
    if unit == "°F":
        return (reading - 32) / 1.8
    if unit == "K":
        return reading - 273.15
    return None


def temperature_side(value: float, minimum: float, maximum: float) -> str:
    """Treat the target endpoints as in range."""
    if value < minimum:
        return "cool"
    if value > maximum:
        return "warm"
    return "in_range"
