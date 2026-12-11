const graphType = "wayne-temperature-graph";
const hour = 3600000;
const sampleInterval = 5 * 60000;
const halfWindow = 15 * 60000;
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

function gridLine(lane, y, label) {
  return `<line class="grid" x1="${lane.left}" x2="${lane.right}" y1="${y}" y2="${y}"></line>
    <text x="${lane.left - 8}" y="${y + 4}" text-anchor="end">${label}</text>`;
}

function verticalScale(lane, min, max) {
  return (value) => lane.bottom - (lane.bottom - lane.top) * (value - min) / (max - min);
}

function niceLimit(value) {
  if (value <= 0) return 0;
  const step = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].find((tick) => tick * step >= value) * step;
}

function feedingPlot(feeds, lane, x, format) {
  const max = niceLimit(Math.max(0, ...feeds.map(({amounts}) => amounts?.reduce((a, b) => a + b, 0) ?? 0)));
  const y = verticalScale(lane, 0, max || 1);
  const bars = feeds.map(({at, amounts}, index) => {
    const column = x(at);
    const gap = Math.min(index ? column - x(feeds[index - 1].at) : Infinity,
      index + 1 < feeds.length ? x(feeds[index + 1].at) - column : Infinity);
    const width = Math.max(2, Math.min(20, gap * 0.72));
    const left = Math.max(lane.left, Math.min(lane.right - width, column - width / 2));
    if (!amounts) return `<circle class="unweighed" cx="${left + width / 2}" cy="${lane.bottom - 4}" r="3.5"></circle>`;
    let total = 0;
    return amounts.map((amount, part) => {
      const bottom = y(total);
      total += amount;
      const top = y(total);
      return `<rect class="amount ${ingredients[part]}" x="${left}" y="${top}" width="${width}" height="${bottom - top}"></rect>`;
    }).join("");
  }).join("");
  return `${max ? gridLine(lane, lane.top, format(max)) : ""}${gridLine(lane, lane.bottom, "0")}${bars}`;
}

function risePlot(feeds, lane, x, format) {
  const rises = feeds.map(({rise_mm}) => rise_mm);
  const min = -niceLimit(-Math.min(0, ...rises));
  const max = niceLimit(Math.max(0, ...rises)) || (min === 0 ? 10 : 0);
  const y = verticalScale(lane, min, max);
  const line = feeds.map(({at, rise_mm}, index) => `${index ? "L" : "M"}${x(at).toFixed(2)},${y(rise_mm).toFixed(2)}`).join("");
  const dots = feeds.map(({at, rise_mm}) => `<circle class="rise-dot" cx="${x(at)}" cy="${y(rise_mm)}" r="4"></circle>`).join("");
  return `${gridLine(lane, lane.top, format(max))}${gridLine(lane, lane.bottom, format(min || 0))}
    ${min < 0 && max > 0 ? gridLine(lane, y(0), Math.min(y(0) - lane.top, lane.bottom - y(0)) >= 16 ? "0" : "") : ""}
    <path class="rise-line" d="${line}"></path>${dots}`;
}

function chartSection(id, title, legend) {
  return `<section class="lane" data-series="${id}" aria-labelledby="heading-${id}">
    <div class="lane-heading"><h3 id="heading-${id}">${title}</h3><span class="unit"></span></div>
    <ul aria-label="${title} legend">${legend}</ul>
    <svg role="img" aria-label="${title} over time"><g class="plot"></g><path class="cursor" hidden></path></svg>
    <p class="empty" hidden></p>
  </section>`;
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
        :host { display: block; color: var(--primary-text-color); }
        ha-card { display: block; padding: clamp(14px, 2vw, 28px); }
        header, .lane-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 0.7rem; }
        h2 { margin: 0; font: 700 clamp(1.2rem, 2vw, 1.6rem)/1.2 Georgia, serif; }
        h3 { margin: 0; font-size: 1rem; }
        header a { color: inherit; font-size: 0.88rem; text-underline-offset: 0.2em; padding-block: 0.6rem; }
        .lane { margin-top: 1rem; border-top: 1px solid var(--divider-color); padding-top: 0.9rem; }
        .unit { color: var(--secondary-text-color); font-size: 0.85rem; white-space: nowrap; }
        ul { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem 1rem; padding: 0; margin: 0.4rem 0; list-style: none; }
        li { display: flex; align-items: center; gap: 0.38rem; font-size: 0.83rem; color: var(--secondary-text-color); }
        li::before { content: ""; flex: none; width: 1.1rem; border-top: 3px solid var(--wayne-plot-reading, #2775af); }
        .lower::before, .upper::before { border-color: var(--wayne-plot-limit, #478767); border-top-style: dashed; border-top-width: 2px; }
        .band-key::before { background: var(--wayne-plot-limit, #478767); opacity: .22; height: 0.7rem; border: 0; }
        .starter { --swatch: var(--wayne-feed-starter, #826858); }
        .flour { --swatch: var(--wayne-feed-flour, #b67034); }
        .water { --swatch: var(--wayne-feed-water, #427893); }
        .ingredient::before { width: .75rem; height: .75rem; background: var(--swatch); border: 0; border-radius: 2px; }
        .unweighed-key::before { width: .47rem; height: .47rem; border: 1.5px solid currentColor; border-radius: 50%; }
        .rise-key::before { border-color: var(--wayne-plot-rise, #704d99); }
        .rise-point::before { width: .5rem; height: .5rem; border: 0; border-radius: 50%; background: var(--wayne-plot-rise, #704d99); }
        svg { width: 100%; display: block; height: 110px; color: var(--secondary-text-color); }
        [data-series="temperature"] svg { height: 155px; }
        svg text { fill: currentColor; font: 12px var(--primary-font-family, sans-serif); }
        .grid, .time-grid { stroke: var(--divider-color, #aaa); stroke-width: 1; }
        .time-grid { stroke-dasharray: 2 4; opacity: .65; }
        .band { fill: var(--wayne-plot-limit, #478767); opacity: .14; }
        .limit { stroke: var(--wayne-plot-limit, #478767); stroke-width: 1.5; stroke-dasharray: 5 3; }
        .actual, .rise-line { fill: none; stroke: var(--wayne-plot-reading, #2775af); stroke-width: 2.5; stroke-linejoin: round; }
        .rise-line { stroke: var(--wayne-plot-rise, #704d99); }
        .rise-dot { fill: var(--wayne-plot-rise, #704d99); }
        .unweighed { fill: var(--ha-card-background, var(--card-background-color)); stroke: currentColor; stroke-width: 1.5; }
        .amount { fill: var(--swatch); }
        .cursor { stroke: currentColor; stroke-width: 1; stroke-dasharray: 3 2; pointer-events: none; }
        .empty, .inspection { background: var(--wayne-sheet, var(--secondary-background-color)); padding: .62rem .8rem; border-radius: .5rem; }
        .empty, .inspection, .reading { color: var(--secondary-text-color); font-size: .88rem; margin: .55rem 0 0; }
        .inspection { white-space: pre-line; }
        svg:focus-visible { outline: 2px solid var(--wayne-focus, var(--primary-color)); }
        [hidden] { display: none !important; }
      </style>
      <ha-card>
        <header><h2></h2><a aria-label="Open temperature history">History</a></header>
        ${chartSection("temperature", "Pantry temperature", '<li>30-minute average</li><li class="band-key">Ideal range</li><li class="lower"></li><li class="upper"></li>')}
        ${chartSection("feeding", "Feed amounts", '<li class="ingredient starter">Starter</li><li class="ingredient flour">Flour</li><li class="ingredient water">Water</li><li class="unweighed-key">Feed without weights</li>')}
        ${chartSection("rise", "Measured rise", '<li class="rise-point">Finished − starting height</li><li class="rise-key">Joined by feeding time</li>')}
        <p class="inspection" hidden></p>
      </ha-card>`;
    this._sections = Object.fromEntries([...this.shadowRoot.querySelectorAll(".lane")].map((lane) => [lane.dataset.series, lane]));
    this._reading = this._sections.temperature.querySelector(".unit");
    this._inspection = this.shadowRoot.querySelector(".inspection");
    for (const [series, section] of Object.entries(this._sections)) {
      const svg = section.querySelector("svg");
      const inspect = (event) => this._showReading(event, series, svg);
      svg.addEventListener("pointermove", inspect);
      svg.addEventListener("pointerdown", inspect);
      svg.addEventListener("pointerleave", (event) => { if (event.pointerType === "mouse") this._showCurrent(); });
      svg.addEventListener("keydown", (event) => this._selectWithKeys(event, series));
    }
    this._sizeObserver = new ResizeObserver(() => this._render());

  }

  setConfig(config) {
    this._config = { ...defaults, ...config };
    const hours = Number(this._config.hours_to_show);
    if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
      throw new Error("Choose a temperature history window between 1 and 168 hours.");
    }
    const care = this._config.show_care_history;
    this.shadowRoot.querySelector("h2").textContent = this._config.title;
    this._sections.feeding.hidden = !care;
    this._sections.rise.hidden = !care;
    this._inspection.hidden = !care;
    for (const section of Object.values(this._sections)) section.querySelector("svg").setAttribute("tabindex", "0");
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
    this._sizeObserver.observe(this);
    this._refresh();
    this._timer = setInterval(() => this._refresh(), 60000);
  }

  disconnectedCallback() {
    this._sizeObserver.disconnect();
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
    const status = this._hass.states[this._config.status_entity]?.attributes;
    const unit = current?.attributes.unit_of_measurement ?? "°C";
    const lower = convert(number(status?.minimum_celsius), "°C", unit);
    const upper = convert(number(status?.maximum_celsius), "°C", unit);
    const width = Math.round(this._sections.temperature.querySelector("svg").getBoundingClientRect().width);
    if (!width) return;
    const key = [current?.state, current?.last_changed, unit, lower, upper, width, this._lastRefresh, this._loading].join("/");
    if (key === this._key) return;
    this._key = key;

    const end = Date.now();
    const start = end - this._config.hours_to_show * hour;
    const left = 36, right = width - 12;
    const x = (at) => left + (right - left) * (at - start) / (end - start);
    this._timeline = { start, end, left, right, x };
    this._points = temperatureHistory(this._records, current, start, end, unit);
    this._feeds = (this._config.show_care_history ? this._trackerHistory?.feeds ?? [] : [])
      .map((feed) => ({...feed, at: Date.parse(feed.time)}))
      .filter(({at}) => at >= start && at <= end).sort((a, b) => a.at - b.at);
    this._rises = this._feeds.filter((feed) => Number.isFinite(feed.rise_mm));
    const language = this._hass.locale?.language;
    const format = new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format;
    const clock = new Intl.DateTimeFormat(language, {timeZone: this._hass.config?.time_zone,
      weekday: "short", hour: "numeric", minute: "2-digit"});
    this._formatTime = (at) => clock.format(new Date(at));
    this._formatTemp = (value) => `${format(value)} ${unit}`;
    const hasTargets = lower !== null && upper !== null;
    for (const [selector, value, label] of [[".lower", lower, "Min"], [".upper", upper, "Max"]]) {
      const legend = this.shadowRoot.querySelector(selector);
      legend.hidden = !hasTargets;
      legend.textContent = hasTargets ? `${label} ${this._formatTemp(value)}` : "";
    }
    this.shadowRoot.querySelector(".band-key").hidden = !hasTargets;
    this.shadowRoot.querySelector("a").href = `/history?${new URLSearchParams({entity_id: this._config.entity, back: "1", start_date: new Date(start).toISOString()})}`;
    this._sections.feeding.querySelector(".unit").textContent = "grams (g)";
    this._sections.rise.querySelector(".unit").textContent = "millimetres (mm)";
    this._unit = unit;
    const values = this._points.map(([, value]) => value).filter((value) => value !== null);
    for (const [series, section] of Object.entries(this._sections)) {
      if (section.hidden) continue;
      const svg = section.querySelector("svg");
      const temperature = series === "temperature";
      const height = temperature ? 155 : 110;
      const lane = { left, right, top: 10, bottom: height - 25 };
      const positions = width >= 670 ? [0, .25, .5, .75, 1] : width >= 300 ? [0, .5, 1] : [0, 1];
      const timeline = positions.map((fraction) => {
        const at = start + (end - start) * fraction;
        const column = x(at);
        const anchor = fraction === 0 ? "start" : fraction === 1 ? "end" : "middle";
        return `<line class="time-grid" x1="${column}" x2="${column}" y1="${lane.top}" y2="${lane.bottom}"></line>
          <text x="${column}" y="${height - 5}" text-anchor="${anchor}">${fraction === 1 ? "Now" : this._formatTime(at)}</text>`;
      }).join("");
      let drawing = "", message = "";
      if (temperature) {
        const range = hasTargets ? [...values, lower, upper] : values;
        const min = range.length ? Math.floor(Math.min(...range)) - 1 : 0;
        const max = range.length ? Math.ceil(Math.max(...range)) + 1 : 1;
        const y = verticalScale(lane, min, max);
        drawing = [min, (min + max) / 2, max].map((v) => gridLine(lane, y(v), format(v))).join("");
        if (hasTargets) {
          drawing += `<rect class="band" x="${left}" y="${y(upper)}" width="${right-left}" height="${y(lower)-y(upper)}"></rect>`;
          drawing += [lower, upper].map((v) => `<line class="limit" x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"></line>`).join("");
        }
        drawing += `<path class="actual" d="${trendPath(this._points, end, x, y)}"></path>`;
        if (this._error) message = "Temperature history could not be loaded.";
        else if (!values.length) message = this._loading ? "Loading sensor history…" : "No pantry sensor readings in this period.";
      } else if (series === "feeding") {
        if (this._feeds.length) drawing = feedingPlot(this._feeds, lane, x, format);
        else message = "No feeds logged in this period.";
      } else {
        if (this._rises.length) drawing = risePlot(this._rises, lane, x, format);
        else message = "No finished rise measurements for feeds in this period.";
      }
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      svg.toggleAttribute("hidden", !temperature && Boolean(message));
      svg.querySelector(".plot").innerHTML = timeline + drawing;
      const empty = section.querySelector(".empty");
      empty.hidden = !message;
      empty.textContent = message;
    }
    this._showCurrent();
  }

  _showCurrent() {
    this.shadowRoot.querySelectorAll(".cursor").forEach((cursor) => cursor.setAttribute("hidden", ""));
    const latest = this._points?.at(-1)?.[1];
    this._reading.textContent = latest == null ? this._unit : `Now ${this._formatTemp(latest)}`;
    this._inspection.textContent = "Tap a line or feed to see its details. Use the arrow keys to move through readings.";
  }

  _showReading(event, series, svg) {
    const t = this._timeline;
    if (!t) return;
    const offset = event.clientX - svg.getBoundingClientRect().left;
    if (offset < t.left || offset > t.right) return this._showCurrent();
    const time = t.start + (offset - t.left) * (t.end - t.start) / (t.right - t.left);
    const entries = series === "feeding" ? this._feeds : series === "rise" ? this._rises : [];
    const feed = nearestByTime(entries, time, (item) => item.at);
    if (series !== "temperature" && (!feed || Math.abs(t.x(feed.at) - offset) > 18)) return this._showCurrent();
    this._inspect(feed?.at ?? time, feed);
  }

  _selectWithKeys(event, series) {
    if (!this._timeline || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const entries = series === "feeding" ? this._feeds : series === "rise" ? this._rises : this._points;
    if (!entries.length) return;
    event.preventDefault();
    const at = (item) => item.at ?? item[0];
    const times = entries.map(at);
    const previous = this._keyboardSeries === series ? this._keyboardTime : null;
    let index = times.length - 1;
    if (event.key === "Home") index = 0;
    else if (previous != null && event.key === "ArrowLeft") index = Math.max(0, times.findLastIndex((t) => t < previous));
    else if (previous != null && event.key === "ArrowRight") {
      const next = times.findIndex((t) => t > previous);
      if (next >= 0) index = next;
    }
    this._keyboardSeries = series;
    this._keyboardTime = times[index];
    this._inspect(times[index], series === "temperature" ? undefined : entries[index]);
  }

  _inspect(time, feed) {
    const raw = this._points.findLast(([at]) => at <= time)?.[1];
    const value = feed?.celsius != null ? `${this._formatTemp(convert(feed.celsius, "°C", this._unit))} at feeding`
      : raw == null ? "No sensor reading" : this._formatTemp(raw);
    const lines = [`${this._formatTime(time)} · ${value}`];
    if (feed) {
      lines.push(feed.amounts ? ingredients.map((name, index) => `${feed.amounts[index]} g ${name}`).join(" · ") : "Feed without recorded weights");
      if (feed.rise_mm != null) lines.push(`${feed.rise_mm > 0 ? "+" : ""}${feed.rise_mm} mm rise (${feed.height_start_mm} → ${feed.height_finish_mm} mm)`);
    }
    (this._config.show_care_history ? this._inspection : this._reading).textContent = lines.join("\n");
    const column = this._timeline.x(time);
    for (const [name, section] of Object.entries(this._sections)) {
      const cursor = section.querySelector(".cursor");
      cursor.setAttribute("d", `M${column},10V${name === "temperature" ? 130 : 85}`);
      cursor.removeAttribute("hidden");
    }
  }

}

if (!customElements.get(graphType)) {
  customElements.define(graphType, WayneTemperatureGraph);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: graphType, name: "Wayne Temperature Graph" });
}
