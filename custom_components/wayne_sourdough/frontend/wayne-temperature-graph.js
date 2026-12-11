const graphType = "wayne-temperature-graph";
const hour = 3600000;
const sampleInterval = 5 * 60000;
const halfWindow = 15 * 60000;
const plot = { left: 36, right: 347, top: 13, bottom: 168 };
const defaults = {
  type: `custom:${graphType}`,
  title: "Pantry temperature · 48 hours",
  entity: "sensor.wayne_pantry_temperature",
  status_entity: "sensor.wayne_status",
  hours_to_show: 48,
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
        .grid { stroke: var(--divider-color, #8d9299); stroke-width: 1; }
        .band { fill: var(--wayne-plot-limit, var(--success-color, #478767)); opacity: 0.13; }
        .limit { stroke: var(--wayne-plot-limit, var(--success-color, #478767)); stroke-width: 1.5; stroke-dasharray: 5 3; }
        .actual { fill: none; stroke: var(--wayne-plot-reading, var(--primary-color, #2775af)); stroke-width: 2; stroke-linejoin: round; }
        .manual { fill: var(--wayne-plot-limit, var(--success-color, #478767)); stroke: var(--ha-card-background, var(--card-background-color)); stroke-width: 1; }
        .cursor { stroke: currentColor; stroke-width: 1; stroke-dasharray: 2 3; pointer-events: none; }
        p { min-height: 1.2em; margin: 0.35rem 0; color: var(--secondary-text-color); }
        ul { display: flex; flex-wrap: wrap; column-gap: 0.8rem; row-gap: 0.35rem; list-style: none; padding: 0; margin: 0.5rem 0 0; font-size: 0.85rem; }
        li { white-space: nowrap; }
        li::before { display: inline-block; content: ""; width: 0.85rem; margin-right: 0.3rem; vertical-align: middle; border-top: 2px solid var(--wayne-plot-reading, var(--primary-color, #2775af)); }
        li.target::before { border-top: 2px dashed var(--wayne-plot-limit, var(--success-color, #478767)); }
        li.manual-key::before { width: 0.48rem; height: 0.48rem; border: 0; border-radius: 50%; background: var(--wayne-plot-limit, var(--success-color, #478767)); }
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
        </ul>
      </ha-card>`;
    this._svg = this.shadowRoot.querySelector("svg");
    this._reading = this.shadowRoot.querySelector(".reading");
    this._cursor = this.shadowRoot.querySelector(".cursor");
    this._svg.addEventListener("pointermove", (event) => this._showReading(event));
    this._svg.addEventListener("pointerdown", (event) => this._showReading(event));
    this._svg.addEventListener("pointerleave", () => this._showCurrent());
  }

  setConfig(config) {
    this._config = { ...defaults, ...config };
    const hours = Number(this._config.hours_to_show);
    if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
      throw new Error("Choose a temperature history window between 1 and 168 hours.");
    }
    this.shadowRoot.querySelector("h2").textContent = this._config.title;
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

  set manualTemperatures(readings) {
    if (readings !== this._manualTemperatures) {
      this._manualTemperatures = readings;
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
    this._manualPoints = (this._manualTemperatures ?? []).map(({time, celsius}) =>
      [Date.parse(time), convert(celsius, "°C", unit)]).filter(([at, value]) =>
      at >= start && at <= end && Number.isFinite(value));
    const values = this._points.map(([, value]) => value).filter((value) => value !== null);
    values.push(...this._manualPoints.map(([, value]) => value));
    const hasTargets = lower !== null && upper !== null;
    if (hasTargets) values.push(lower, upper);
    const floor = values.length ? Math.floor(Math.min(...values)) - 1 : 0;
    const ceiling = values.length ? Math.ceil(Math.max(...values)) + 1 : 1;
    const x = (time) => plot.left + (plot.right - plot.left) * (time - start) / (end - start);
    const y = (value) => plot.bottom - (plot.bottom - plot.top) * (value - floor) / (ceiling - floor);
    this._plot = { start, end };

    const formatting = new Intl.NumberFormat(this._hass.locale?.language, { maximumFractionDigits: 1 });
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
      const height = y(value);
      return `<line class="grid" x1="${plot.left}" x2="${plot.right}" y1="${height}" y2="${height}"></line>
        <text x="31" y="${height + 4}" text-anchor="end">${formatting.format(value)}</text>`;
    }).join("");
    const targetLine = (value) => `<line class="limit" x1="${plot.left}" x2="${plot.right}" y1="${y(value)}" y2="${y(value)}"></line>`;
    const band = hasTargets ? `<rect class="band" x="${plot.left}" y="${y(upper)}" width="${plot.right - plot.left}" height="${y(lower) - y(upper)}"></rect>
      ${targetLine(lower)}${targetLine(upper)}` : "";
    const manual = this._manualPoints.map(([at, value]) => `<circle class="manual" cx="${x(at).toFixed(2)}" cy="${y(value).toFixed(2)}" r="3"></circle>`).join("");
    this.shadowRoot.querySelector(".manual-key").hidden = !this._manualPoints.length;
    this._svg.querySelector(".plot").innerHTML = `${grid}${band}
      <path class="actual" d="${trendPath(this._points, end, x, y)}"></path>
      ${manual}
      <text x="${plot.left}" y="188">${Number(this._config.hours_to_show)}h ago</text>
      <text x="${(plot.left + plot.right) / 2}" y="188" text-anchor="middle">${this._config.hours_to_show / 2}h ago</text>
      <text x="${plot.right}" y="188" text-anchor="end">Now</text>`;
    this._showCurrent();
  }

  _showCurrent() {
    this._cursor.setAttribute("hidden", "");
    const latest = this._points?.at(-1)?.[1];
    const hasData = this._points?.some(([, value]) => value !== null);
    if (this._error) this._reading.textContent = "Temperature history could not be loaded.";
    else if (this._loading && !hasData) this._reading.textContent = "Loading temperature history…";
    else if (!hasData) this._reading.textContent = this._manualPoints?.length ? "Manual temperature readings" : "No temperature readings recorded.";
    else this._reading.textContent = latest == null ? "Current temperature unavailable" : `Now ${this._format(latest)}`;
  }

  _showReading(event) {
    if (!this._plot || (!this._points?.length && !this._manualPoints?.length)) return;
    const bounds = this._svg.getBoundingClientRect();
    if (!bounds.width) return;
    const x = (event.clientX - bounds.left) * 354 / bounds.width;
    if (x < plot.left || x > plot.right) return this._showCurrent();
    const timePerColumn = (this._plot.end - this._plot.start) / (plot.right - plot.left);
    const time = this._plot.start + timePerColumn * (x - plot.left);
    const manual = this._manualPoints.reduce((nearest, point) => Math.abs(point[0] - time) < Math.abs((nearest?.[0] ?? Infinity) - time) ? point : nearest, null);
    const selectedManual = manual && Math.abs(manual[0] - time) <= 5 * timePerColumn;
    const point = this._points.findLast(([at]) => at <= time);
    const formattedTime = new Intl.DateTimeFormat(this._hass.locale?.language, {
      timeZone: this._hass.config?.time_zone, weekday: "short", hour: "numeric", minute: "2-digit",
    }).format(new Date(selectedManual ? manual[0] : time));
    const value = point?.[1] == null ? "No reading" : this._format(point[1]);
    this._reading.textContent = selectedManual ? `${formattedTime} · ${this._format(manual[1])} (manual)` : `${formattedTime} · ${value}`;
    this._cursor.setAttribute("d", `M${x},${plot.top}V${plot.bottom}`);
    this._cursor.removeAttribute("hidden");
  }
}

if (!customElements.get(graphType)) {
  customElements.define(graphType, WayneTemperatureGraph);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: graphType, name: "Wayne Temperature Graph" });
}
