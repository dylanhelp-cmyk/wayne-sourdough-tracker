"""Feeding and temperature rules that do not depend on Home Assistant."""

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from math import gcd, isfinite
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


def fridge_schedule(
    now: datetime,
    feed_time: time,
    since: datetime,
    last_feed: datetime | None,
    timezone: ZoneInfo,
) -> tuple[FeedingSchedule, str]:
    """Allow one fridge reminder in each week from the first due date."""
    today = now.astimezone(timezone).date()
    anchor = max(since, last_feed or since).astimezone(timezone).date()
    due_day = anchor + timedelta(days=7)
    first_due = datetime.combine(due_day, feed_time, timezone)
    weeks_overdue = max(0, (today - due_day).days // 7)
    reminder_day = due_day + timedelta(weeks=weeks_overdue)
    reminder = datetime.combine(reminder_day, feed_time, timezone)
    eligible = now.timestamp() >= reminder.timestamp()
    if today > due_day:
        state = "overdue"
    else:
        state = "due" if eligible else "on_track"
    return FeedingSchedule(state, first_due, eligible), reminder_day.isoformat()


def feed_ratio(amounts: list[int | float]) -> str:
    """Display matching weight ratios consistently at different batch sizes."""
    tenths = [round(amount * 10) for amount in amounts]
    divisor = gcd(*tenths)
    return ":".join(str(amount // divisor) for amount in tenths)


def build_plan(
    mix_at: datetime,
    dough_grams: int,
    reserve_grams: int,
    parts: list[int],
    rise_hours: float,
    fridge_lead_hours: float,
    from_fridge: bool,
) -> dict:
    """Work backward from mixing time and scale a feed to the target weight."""
    total = dough_grams + reserve_grams
    scale = total / sum(parts)
    first, second = [round(part * scale, 1) for part in parts[:2]]
    feed_at = mix_at - timedelta(hours=rise_hours)
    return {
        "mix_at": mix_at.isoformat(),
        "feed_at": feed_at.isoformat(),
        "take_out_at": (
            (feed_at - timedelta(hours=fridge_lead_hours)).isoformat()
            if from_fridge
            else None
        ),
        "amounts": [first, second, round(total - first - second, 1)],
        "ratio": feed_ratio(parts),
        "dough_grams": dough_grams,
        "reserve_grams": reserve_grams,
        "rise_hours": rise_hours,
        "fridge_lead_hours": fridge_lead_hours,
    }


def compare_rises(records: list[dict]) -> dict:
    """Group ratings and measured rises by ratio and temperature band."""
    groups = {}
    missing = 0
    for record in records:
        rating = record.get("rating")
        rise = record.get("rise_mm")
        if rating is None and rise is None:
            continue
        if record.get("ratio") is None or record.get("celsius") is None:
            missing += 1
            continue
        band = int(record["celsius"] // 2) * 2
        key = (
            record.get("experiment", ""),
            record.get("variant", ""),
            record["ratio"],
            band,
        )
        row = groups.setdefault(
            key, {"good": 0, "average": 0, "poor": 0, "measured": 0, "rise_total_mm": 0}
        )
        if rating is not None:
            row[rating] += 1
        if rise is not None:
            row["measured"] += 1
            row["rise_total_mm"] += rise
    return {
        "groups": [
            {
                "experiment": experiment,
                "variant": variant,
                "ratio": ratio,
                "band": band,
                **groups[(experiment, variant, ratio, band)],
            }
            for experiment, variant, ratio, band in sorted(
                groups, key=lambda key: (key[2], key[3], key[0], key[1])
            )
        ],
        "incomplete": missing,
    }
