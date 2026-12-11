const graphType = "wayne-temperature-graph";
const hour = 3600000;
const sampleInterval = 5 * 60000;
const halfWindow = 15 * 60000;
const plot = { left: 36, right: 347, top: 13, bottom: 168 };
const feedingPlot = { top: 207, bottom: 263 };
const risePlot = { top: 298, bottom: 352 };
const ingredients = ["starter", "flour", "water"];
const defaults = {
  type: `custom:${graphType}`,
  title: "Pantry temperature · 48 hours",
  entity: "sensor.wayne_pantry_temperature",
  status_entity: "sensor.wayne_status",
  hours_to_show: 48,
  show_care_history: false,
};

function number(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const reading = Number(value);
  return Number.isFinite(reading) ? reading : null;
}

function convert(value, from, to) {
  if (value === null || from === to) return value;
  const celsius = from === "°F" ? (value - 32) / 1.8 : from === "K" ? value - 273.15 : value;
  return to === "°F" ? celsius * 1.8 + 32 : to === "K" ? celsius + 273.15 : celsius;
}

function timestamp(row) {
  const numeric = row.lu ?? row.lc;
  return numeric == null ? Date.parse(row.last_updated ?? row.last_changed) : numeric * 1000;
}

function temperatureHistory(records, current, start, end, unit) {
  let readingUnit = unit;
  const points = new Map();
  for (const record of [...records, ...(current ? [current] : [])]) {
    const time = timestamp(record);
    if (!Number.isFinite(time) || time > end) continue;
    readingUnit = (record.a ?? record.attributes)?.unit_of_measurement ?? readingUnit;
    points.set(time, convert(number(record.s ?? record.state), readingUnit, unit));
  }
  const sorted = [...points.entries()].sort(([a], [b]) => a - b);
  const first = sorted.findIndex(([time]) => time >= start);
  if (first < 0) return sorted.length ? [[start, sorted.at(-1)[1]]] : [];
  const visible = sorted.slice(first);
  if (first > 0 && visible[0][0] !== start) visible.unshift([start, sorted[first - 1][1]]);
  return visible;
}

function averageSegment(points, end) {
  const start = points[0][0];
  if (start === end) return [points[0]];
  // Recorder readings hold until the next change. Integrate by time so that
  // a cluster of frequent updates does not outweigh an equally long quiet period.
  const areas = [0];
  for (let i = 1; i < points.length; i += 1) {
    const [previousTime, previousValue] = points[i - 1];
    areas.push(areas[i - 1] + (points[i][0] - previousTime) * previousValue);
  }
  function areaAt(time) {
    let low = 0;
    let high = points.length;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (points[middle][0] <= time) low = middle;
      else high = middle;
    }
    const [at, value] = points[low];
    return areas[low] + (time - at) * value;
  }
  const samples = [];
  for (let time = start; ; time = Math.min(time + sampleInterval, end)) {
    const from = Math.max(start, time - halfWindow);
    const to = Math.min(end, time + halfWindow);
    samples.push([time, (areaAt(to) - areaAt(from)) / (to - from)]);
    if (time === end) return samples;
  }
}

export function trendPath(points, end, x, y) {
  const paths = [];
  let segment = [];
  for (const [time, value] of [...points, [end, null]]) {
    if (value !== null) segment.push([time, value]);
    else if (segment.length) {
      const samples = averageSegment(segment, time);
      paths.push(samples.map(([at, average], index) =>
        `${index ? "L" : "M"}${x(at).toFixed(2)},${y(average).toFixed(2)}`).join(""));
      segment = [];
    }
  }
  return paths.join("");
}

function axisLine(height, label = "") {
  return `<line class="grid" x1="${plot.left}" x2="${plot.right}" y1="${height}" y2="${height}"></line>
    <text x="31" y="${height + 4}" text-anchor="end">${label}</text>`;
}

function verticalScale(lane, min, max) {
  return (value) => lane.bottom - (lane.bottom - lane.top) * (value - min) / (max - min);
}

function laneHeading(lane, title) {
  return `<text class="lane-title" x="${plot.left}" y="${lane.top - 9}">${title}</text>`;
}

function niceLimit(value) {
  if (value <= 0) return 0;
  const step = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].find((tick) => tick * step >= value) * step;
}

export function careHistoryPlot(feeds, x, format) {
  const totals = feeds.map((feed) => feed.amounts?.reduce((sum, amount) => sum + amount, 0) ?? 0);
  const feedMax = niceLimit(Math.max(0, ...totals)) || 100;
  const feedY = verticalScale(feedingPlot, 0, feedMax);
  const bars = feeds.map(({at, amounts}, index) => {
    const column = x(at);
    const gap = Math.min(index ? column - x(feeds[index - 1].at) : Infinity,
      index + 1 < feeds.length ? x(feeds[index + 1].at) - column : Infinity);
    const width = Math.max(2, Math.min(15, gap * 0.72));
    const left = Math.max(plot.left, Math.min(plot.right - width, column - width / 2));
    if (!amounts) return `<line class="unmeasured-feed" x1="${left}" x2="${left + width}" y1="${feedingPlot.bottom - 2}" y2="${feedingPlot.bottom - 2}"></line>`;
    let total = 0;
    return amounts.map((amount, part) => {
      const bottom = feedY(total);
      total += amount;
      const top = feedY(total);
      return `<rect class="amount ${ingredients[part]}" x="${left}" y="${top}" width="${width}" height="${bottom - top}"></rect>`;
    }).join("");
  }).join("");

  const measured = feeds.filter((feed) => feed.rise_mm != null);
  const rises = measured.map((feed) => feed.rise_mm);
  const riseMin = -niceLimit(-Math.min(0, ...rises));
  const riseMax = niceLimit(Math.max(0, ...rises)) || (riseMin === 0 ? 50 : 0);
  const riseY = verticalScale(risePlot, riseMin, riseMax);
  const line = measured.map(({at, rise_mm}, index) => `${index ? "L" : "M"}${x(at).toFixed(2)},${riseY(rise_mm).toFixed(2)}`).join("");
  const dots = measured.map(({at, rise_mm}) => `<circle class="rise-dot" cx="${x(at)}" cy="${riseY(rise_mm)}" r="3.1"></circle>`).join("");

  return `${laneHeading(feedingPlot, "Feeding amounts (g)")}
    ${axisLine(feedingPlot.top, format(feedMax))}${axisLine(feedingPlot.bottom, "0")}
    ${bars || `<text class="empty" x="${plot.left + 8}" y="${feedingPlot.top + 32}">No feedings in this window</text>`}
    ${laneHeading(risePlot, "Measured rise (mm)")}
    ${axisLine(risePlot.top, format(riseMax))}${axisLine(risePlot.bottom, format(riseMin || 0))}
    ${riseMin < 0 && riseMax > 0 ? axisLine(riseY(0), "0") : ""}
    <path class="rise-line" d="${line}"></path>${dots || `<text class="empty" x="${plot.left + 8}" y="${risePlot.top + 30}">No measured rises in this window</text>`}`;
}

function nearestByTime(items, time, getTime) {
  return items.reduce((nearest, item) => {
    const distance = Math.abs(getTime(item) - time);
    return !nearest || distance < Math.abs(getTime(nearest) - time) ? item : nearest;
  }, null);
}

class WayneTemperatureGraph extends HTMLElement {
  static getStubConfig() {
    return { ...defaults };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._records = [];
    this._request = 0;
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { padding: 1rem; }
        header { display: flex; align-items: start; justify-content: space-between; gap: 0.6rem; }
        h2 { margin: 0; font-size: 1.15rem; font-weight: 650; line-height: 1.3; }
        a { color: var(--primary-text-color); font-size: 1.55rem; line-height: 1; padding: 0.1rem 0.3rem; text-decoration: none; }
        svg { width: 100%; display: block; overflow: visible; color: var(--secondary-text-color); }
        svg text { fill: currentColor; font: 11px var(--primary-font-family, sans-serif); }
        .lane-title { fill: var(--primary-text-color); font-weight: 650; }
        .empty { font-size: 10px; }
        .grid { stroke: var(--divider-color, #8d9299); stroke-width: 1; }
        .time-grid { opacity: 0.6; }
        .band { fill: var(--wayne-plot-limit, var(--success-color, #478767)); opacity: 0.13; }
        .limit { stroke: var(--wayne-plot-limit, var(--success-color, #478767)); stroke-width: 1.5; stroke-dasharray: 5 3; }
        .actual { fill: none; stroke: var(--wayne-plot-reading, var(--primary-color, #2775af)); stroke-width: 2; stroke-linejoin: round; }
        .manual { fill: var(--wayne-plot-limit, var(--success-color, #478767)); stroke: var(--ha-card-background, var(--card-background-color)); stroke-width: 1; }
        .starter { --swatch: var(--wayne-feed-starter, #89735d); }
        .flour { --swatch: var(--wayne-feed-flour, #a56a35); }
        .water { --swatch: var(--wayne-feed-water, #497c9e); }
        .amount { fill: var(--swatch); }
        .unmeasured-feed { stroke: currentColor; stroke-width: 1.5; stroke-dasharray: 2 2; }
        .rise-line { fill: none; stroke: var(--wayne-plot-rise, #704d99); stroke-width: 2; }
        .rise-dot { fill: var(--wayne-plot-rise, #704d99); stroke: var(--ha-card-background, var(--card-background-color)); stroke-width: 0.75; }
        .cursor { stroke: currentColor; stroke-width: 1; stroke-dasharray: 2 3; pointer-events: none; }
        p { min-height: 1.2em; margin: 0.35rem 0; color: var(--secondary-text-color); }
        .inspection { min-height: 3.4em; padding: 0.5rem 0.6rem; border-radius: 0.5rem; font-size: 0.86em; white-space: pre-line; }
        ul { display: flex; flex-wrap: wrap; column-gap: 0.8rem; row-gap: 0.35rem; list-style: none; padding: 0; margin: 0.5rem 0 0; font-size: 0.85rem; }
        li { white-space: nowrap; }
        li::before { display: inline-block; content: ""; width: 0.85rem; margin-right: 0.3rem; vertical-align: middle; border-top: 2px solid var(--wayne-plot-reading, var(--primary-color, #2775af)); }
        li.target::before { border-top: 2px dashed var(--wayne-plot-limit, var(--success-color, #478767)); }
        li.manual-key::before { width: 0.48rem; height: 0.48rem; border: 0; border-radius: 50%; background: var(--wayne-plot-limit, var(--success-color, #478767)); }
        li.amount-key::before { width: 0.65rem; height: 0.65rem; border: 0; border-radius: 2px; background: var(--swatch); }
        li.rise-key::before { border-color: var(--wayne-plot-rise, #704d99); }
        [hidden] { display: none !important; }
      </style>
      <ha-card>
        <header><h2></h2><a aria-label="Open temperature history">›</a></header>
        <p class="reading"></p>
        <svg viewBox="0 0 354 193" role="img" aria-label="Thirty-minute pantry temperature trend and ideal limits">
          <g class="plot"></g><path class="cursor" hidden></path>
        </svg>
        <ul aria-label="Graph legend">
          <li>30 min average</li><li class="target lower"></li><li class="target upper"></li><li class="manual-key" hidden>Manual readings</li>
          <li class="amount-key starter" hidden>Starter</li><li class="amount-key flour" hidden>Flour</li><li class="amount-key water" hidden>Water</li>
          <li class="rise-key" hidden>Rise at feeding time</li>
        </ul>
        <p class="inspection" hidden></p>
      </ha-card>`;
    this._svg = this.shadowRoot.querySelector("svg");
    this._reading = this.shadowRoot.querySelector(".reading");
    this._inspection = this.shadowRoot.querySelector(".inspection");
    this._cursor = this.shadowRoot.querySelector(".cursor");
    this._svg.addEventListener("pointermove", (event) => this._showReading(event));
    this._svg.addEventListener("pointerdown", (event) => this._showReading(event));
    this._svg.addEventListener("pointerleave", () => this._showCurrent());
    this._svg.addEventListener("keydown", (event) => this._selectWithKeys(event));
  }

  setConfig(config) {
    this._config = { ...defaults, ...config };
    const hours = Number(this._config.hours_to_show);
    if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
      throw new Error("Choose a temperature history window between 1 and 168 hours.");
    }
    const care = this._config.show_care_history;
    this.shadowRoot.querySelector("h2").textContent = this._config.title;
    this._svg.setAttribute("viewBox", care ? "0 0 354 377" : "0 0 354 193");
    this._svg.setAttribute("aria-label", care
      ? "Shared timeline for pantry temperature, feeding weights, and measured rise. Arrow keys select feedings."
      : "Thirty-minute pantry temperature trend and ideal limits");
    this._svg.toggleAttribute("tabindex", care);
    if (care) this._svg.setAttribute("tabindex", "0");
    this._inspection.hidden = !care;
    for (const item of this.shadowRoot.querySelectorAll(".amount-key, .rise-key")) item.hidden = !care;
    this._records = [];
    this._key = undefined;
    this._refresh();
  }

  set hass(hass) {
    const previous = this._hass;
    this._hass = hass;
    if (!previous || (previous.connected === false && hass.connected)) this._refresh();
    this._render();
  }

  set trackerHistory(data) {
    if (data !== this._trackerHistory) {
      this._trackerHistory = data;
      this._key = undefined;
    }
  }

  connectedCallback() {
    this._refresh();
    this._timer = setInterval(() => this._refresh(), 60000);
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._request += 1;
    this._loading = false;
  }

  getCardSize() { return 4; }

  getGridOptions() { return { columns: 12, rows: "auto", min_columns: 6 }; }

  async _refresh() {
    if (!this.isConnected || !this._config || !this._hass) return;
    const request = ++this._request;
    const entity = this._config.entity;
    const now = Date.now();
    this._loading = true;
    this._render();
    try {
      const history = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(now - this._config.hours_to_show * hour).toISOString(),
        end_time: new Date(now).toISOString(),
        entity_ids: [entity],
        minimal_response: true,
      });
      if (request !== this._request) return;
      this._records = history[entity] ?? [];
      this._error = false;
    } catch {
      if (request !== this._request) return;
      this._error = true;
    }
    this._lastRefresh = now;
    this._loading = false;
    this._key = undefined;
    this._render();
  }

  _render() {
    if (!this._config || !this._hass) return;
    const current = this._hass.states[this._config.entity];
    const state = this._hass.states[this._config.status_entity]?.attributes;
    const unit = current?.attributes.unit_of_measurement ?? "°C";
    const lower = convert(number(state?.minimum_celsius), "°C", unit);
    const upper = convert(number(state?.maximum_celsius), "°C", unit);
    const key = [current?.state, current?.last_changed, unit, lower, upper, this._lastRefresh, this._loading].join("/");
    if (key === this._key) return;
    this._key = key;

    const end = Date.now();
    const start = end - this._config.hours_to_show * hour;
    this._points = temperatureHistory(this._records, current, start, end, unit);
    this._manualPoints = (this._trackerHistory?.manual_temperatures ?? []).map(({time, celsius}) =>
      [Date.parse(time), convert(celsius, "°C", unit)]).filter(([at, value]) =>
      at >= start && at <= end && Number.isFinite(value));
    const values = this._points.map(([, value]) => value).filter((value) => value !== null);
    values.push(...this._manualPoints.map(([, value]) => value));
    const hasTargets = lower !== null && upper !== null;
    if (hasTargets) values.push(lower, upper);
    const floor = values.length ? Math.floor(Math.min(...values)) - 1 : 0;
    const ceiling = values.length ? Math.ceil(Math.max(...values)) + 1 : 1;
    const x = (time) => plot.left + (plot.right - plot.left) * (time - start) / (end - start);
    const care = this._config.show_care_history;
    const temperaturePlot = care ? {...plot, top: 27} : plot;
    const y = verticalScale(temperaturePlot, floor, ceiling);
    this._feedPoints = care ? (this._trackerHistory?.feeds ?? []).map((feed) => ({...feed, at: Date.parse(feed.time)}))
      .filter(({at}) => at >= start && at <= end).sort((a, b) => a.at - b.at) : [];
    const bottom = care ? risePlot.bottom : plot.bottom;
    this._plot = { start, end, top: temperaturePlot.top, bottom, x };

    const formatting = new Intl.NumberFormat(this._hass.locale?.language, { maximumFractionDigits: 1 });
    this._unit = unit;
    this._format = (value) => `${formatting.format(value)} ${unit}`;
    const anchor = this.shadowRoot.querySelector("a");
    anchor.href = `/history?${new URLSearchParams({entity_id: this._config.entity, back: "1", start_date: new Date(start).toISOString()})}`;
    for (const [className, value, label] of [["lower", lower, "Ideal min"], ["upper", upper, "Ideal max"]]) {
      const legend = this.shadowRoot.querySelector(`.${className}`);
      legend.hidden = !hasTargets;
      legend.textContent = hasTargets ? `${label} ${this._format(value)}` : "";
    }
    const grid = Array.from({length: 4}, (_, index) => {
      const value = floor + (ceiling - floor) * index / 3;
      return axisLine(y(value), formatting.format(value));
    }).join("");
    const targetLine = (value) => `<line class="limit" x1="${plot.left}" x2="${plot.right}" y1="${y(value)}" y2="${y(value)}"></line>`;
    const band = hasTargets ? `<rect class="band" x="${plot.left}" y="${y(upper)}" width="${plot.right - plot.left}" height="${y(lower) - y(upper)}"></rect>
      ${targetLine(lower)}${targetLine(upper)}` : "";
    const manual = this._manualPoints.map(([at, value]) => `<circle class="manual" cx="${x(at).toFixed(2)}" cy="${y(value).toFixed(2)}" r="3"></circle>`).join("");
    const middle = (plot.left + plot.right) / 2;
    const timeGrid = care ? [plot.left, middle, plot.right].map((column) => `<line class="grid time-grid" x1="${column}" x2="${column}" y1="${temperaturePlot.top}" y2="${bottom}"></line>`).join("") : "";
    const title = care ? laneHeading(temperaturePlot, `Pantry temperature (${["°C", "°F", "K"].includes(unit) ? unit : "°C"})`) : "";
    this.shadowRoot.querySelector(".manual-key").hidden = !this._manualPoints.length;
    this._svg.querySelector(".plot").innerHTML = `${title}${timeGrid}${grid}${band}
      <path class="actual" d="${trendPath(this._points, end, x, y)}"></path>
      ${manual}${care ? careHistoryPlot(this._feedPoints, x, formatting.format) : ""}
      <text x="${plot.left}" y="${bottom + 20}">${Number(this._config.hours_to_show)}h ago</text>
      <text x="${middle}" y="${bottom + 20}" text-anchor="middle">${this._config.hours_to_show / 2}h ago</text>
      <text x="${plot.right}" y="${bottom + 20}" text-anchor="end">Now</text>`;
    this._showCurrent();
  }

  _showCurrent() {
    this._cursor.setAttribute("hidden", "");
    this._inspection.textContent = "Hover or tap the graph to see the recorded values.";
    const latest = this._points?.at(-1)?.[1];
    const hasData = this._points?.some(([, value]) => value !== null);
    if (this._error) this._reading.textContent = "Temperature history could not be loaded.";
    else if (this._loading && !hasData) this._reading.textContent = "Loading temperature history…";
    else if (!hasData) this._reading.textContent = this._manualPoints?.length ? "Manual temperature readings" : "No temperature readings recorded.";
    else this._reading.textContent = latest == null ? "Current temperature unavailable" : `Now ${this._format(latest)}`;
  }

  _showReading(event) {
    if (!this._plot) return;
    const bounds = this._svg.getBoundingClientRect();
    if (!bounds.width) return;
    const x = (event.clientX - bounds.left) * 354 / bounds.width;
    if (x < plot.left || x > plot.right) return this._showCurrent();
    const timePerColumn = (this._plot.end - this._plot.start) / (plot.right - plot.left);
    const time = this._plot.start + timePerColumn * (x - plot.left);
    const vertical = (event.clientY - bounds.top) * (this._plot.bottom + 25) / bounds.height;
    const feed = nearestByTime(this._feedPoints, time, (item) => item.at);
    if (feed && vertical > plot.bottom && Math.abs(feed.at - time) <= 8 * timePerColumn) {
      this._inspect(feed.at, feed);
      return;
    }
    const manual = nearestByTime(this._manualPoints, time, ([at]) => at);
    const selectedManual = manual && Math.abs(manual[0] - time) <= 5 * timePerColumn;
    this._inspect(selectedManual ? manual[0] : time, undefined, selectedManual ? manual[1] : undefined);
  }

  _selectWithKeys(event) {
    if (!this._feedPoints?.length || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(this._feedPoints.length - 1,
      this._keyboardFeed == null ? this._feedPoints.length - 1 : this._keyboardFeed + (event.key === "ArrowLeft" ? -1 : 1)));
    this._keyboardFeed = index;
    const feed = this._feedPoints[index];
    this._inspect(feed.at, feed);
  }

  _inspect(time, feed, manual) {
    const formattedTime = new Intl.DateTimeFormat(this._hass.locale?.language, {
      timeZone: this._hass.config?.time_zone, weekday: "short", hour: "numeric", minute: "2-digit",
    }).format(new Date(time));
    const raw = this._points.findLast(([at]) => at <= time)?.[1];
    const value = manual !== undefined ? `${this._format(manual)} (manual)`
      : feed?.celsius != null ? `${this._format(convert(feed.celsius, "°C", this._unit))} at feeding`
      : raw == null ? "No sensor reading" : this._format(raw);
    const lines = [`${formattedTime} · ${value}`];
    if (feed) {
      lines.push(feed.amounts ? ingredients.map((name, index) => `${feed.amounts[index]} g ${name}`).join(" · ") : "Feeding · amounts unrecorded");
      if (feed.rise_mm != null) lines.push(`${feed.rise_mm > 0 ? "+" : ""}${feed.rise_mm} mm rise (${feed.height_start_mm} → ${feed.height_finish_mm} mm)`);
      else if (feed.rating) lines.push(`${feed.rating[0].toUpperCase()}${feed.rating.slice(1)} rise`);
    }
    const output = this._config.show_care_history ? this._inspection : this._reading;
    output.textContent = lines.join("\n");
    this._cursor.setAttribute("d", `M${this._plot.x(time)},${this._plot.top}V${this._plot.bottom}`);
    this._cursor.removeAttribute("hidden");
  }
}

if (!customElements.get(graphType)) {
  customElements.define(graphType, WayneTemperatureGraph);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: graphType, name: "Wayne Temperature Graph" });
}
