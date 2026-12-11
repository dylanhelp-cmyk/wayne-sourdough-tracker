import { dashboardMarkup, dashboardStyles } from "./wayne-dashboard.js?v=0.6.0";
import { renderTools, riseLabel, toolsStyles } from "./wayne-tools.js?v=0.6.0";
import "./wayne-temperature-graph.js?v=0.6.0";

const cardType = "wayne-sourdough-card";
const defaults = {
  type: `custom:${cardType}`,
  mode: "compact",
  entity: "sensor.wayne_status",
  temperature_entity: "sensor.wayne_pantry_temperature",
  feed_button: "button.wayne_log_feeding",
  dashboard_path: "/wayne-sourdough/monitor",
};

const moods = new Set(["happy", "neutral", "angry"]);
const feedingLabels = {
  first_feed: "Ready for his first logged feed",
  due: "Feed due",
  overdue: "Feeding overdue",
};
const temperatureLabels = {
  unassigned: "No sensor assigned",
  unavailable: "Sensor unavailable",
  in_range: "Pantry in range",
  warm: "Pantry too warm",
  cool: "Pantry too cool",
  fridge_pause: "Pantry alerts paused",
};

const styles = `
  :host { display: block; }
  ha-card { overflow: hidden; }
  [hidden] { display: none !important; }
  .hero {
    display: flex; align-items: center; gap: clamp(0.75rem, 4vw, 1.6rem);
    padding: clamp(1rem, 5vw, 2rem); color: #32251c;
    background: radial-gradient(ellipse at 10% 100%, #eed6aa, transparent 60%), #faf1e0;
  }
  .hero[data-mood="happy"] { background-color: #ecf3e1; }
  .hero[data-mood="angry"] { background-color: #fbe8dd; }
  .hero h2 { margin: 0; font: 700 clamp(2.4rem, 9vw, 3.8rem)/1.02 Georgia, serif; }
  .hero p { margin: 0.35rem 0 0; line-height: 1.35; }
  .status { font-weight: 700; }
  .art {
    flex: 0 0 auto; width: clamp(5.5rem, 27%, 9rem); aspect-ratio: 1;
    object-fit: contain; animation: sway 5s ease-in-out infinite;
  }
  .hero[data-mood="angry"] .art { animation: frown 4s ease-in-out infinite; }
  @keyframes sway { 45% { transform: translateY(-3%) rotate(-2deg); } }
  @keyframes frown {
    10%, 25% { transform: rotate(-3deg); }
    16% { transform: rotate(3deg); }
  }
  @media (prefers-reduced-motion: reduce) { .hero .art { animation: none !important; } }
  .compact {
    padding: 0.65rem 0.8rem; gap: 0.65rem; min-height: 4.2rem;
    text-decoration: none; min-width: 0;
  }
  .compact:focus-visible { outline: 3px solid var(--primary-color); outline-offset: -4px; }
  .compact h2 { font-size: 1.22rem; }
  .compact p { font-size: 0.83rem; line-height: 1.3; }
  .compact .art { width: clamp(2.7rem, 25%, 4.25rem); }
  .compact-link { display: block; color: var(--primary-text-color); text-decoration: none; }
  .compact-link:focus-visible { outline: 3px solid var(--primary-color); outline-offset: -4px; }
  .compact-details { padding: 0.65rem 0.8rem; }
  .compact-details dl {
    grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0; gap: 0.45rem;
  }
  .compact-details dl div { padding: 0.4rem 0.5rem; }
  .compact-details dd { font-size: 0.87rem; }
  .mode-pill { font-size: 0.78rem; font-weight: 650; }
  .mode-switch { margin: 0 0 0.85rem; }
  dl {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9.2rem), 1fr));
    gap: 0.6rem; margin: 0 0 0.9rem;
  }
  dl div { padding: 0.7rem; border: 1px solid var(--divider-color); border-radius: 12px; }
  dt { font-size: 0.8rem; color: var(--secondary-text-color); margin-bottom: 0.25rem; }
  dd { margin: 0; font-weight: 650; line-height: 1.4; }
  button {
    width: 100%; min-height: 48px; border: 0; border-radius: 12px;
    color: #fff8ee; background: #714224; font: inherit; font-weight: 750; cursor: pointer;
  }
  button:disabled { opacity: 0.55; cursor: default; }
  button:focus-visible { outline: 3px solid var(--primary-color); outline-offset: 3px; }
  .secondary { margin: 0.65rem 0 0; color: var(--secondary-text-color); font-size: 0.85rem; }
  h3 { font-size: 0.9rem; margin: 0.6rem 0 0.25rem; }
  ul { margin: 0; padding: 0 0 0 1.2rem; }
  li { padding: 0.17rem 0; }
`;

const hero = `
  <img class="art" alt="" width="144" height="144">
  <div><h2>Wayne</h2><p class="mode-pill"></p><p class="status"></p><p class="current"></p></div>
`;

const compact = `
  <a class="compact-link">
    <div class="hero compact">${hero}</div>
    <div class="compact-details">
      <dl>
        <div><dt>Last fed</dt><dd class="last-feed"></dd></div>
        <div><dt>Scheduled feed</dt><dd class="next-feed"></dd></div>
        <div><dt>Last feed ratio</dt><dd class="last-ratio"></dd></div>
        <div><dt>Latest rise</dt><dd class="last-rise"></dd></div>
      </dl>
    </div>
  </a>
`;

function dateLabel(value, hass) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(hass.locale?.language, {
    timeZone: hass.config?.time_zone,
    weekday: "short", day: "numeric", month: "short",
    hour: "numeric", minute: "2-digit",
  }).format(new Date(value));
}

class WayneCard extends HTMLElement {
  static getStubConfig() {
    return { ...defaults };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._formState = {};
    this._toolsRequest = 0;
  }

  connectedCallback() {
    if (!this._toolsData) this._toolsKey = undefined;
    this._render();
  }

  setConfig(config) {
    this._config = { ...defaults, ...config };
    if (!["compact", "monitor"].includes(this._config.mode)) {
      throw new Error("Wayne card mode must be compact or monitor.");
    }
    this._compact = this._config.mode === "compact";
    this.shadowRoot.innerHTML = `
      <style>${styles}${this._compact ? "" : dashboardStyles + toolsStyles}</style>
      ${this._compact ? `<ha-card>${compact}</ha-card>` : dashboardMarkup}
    `;
    this._hero = this.shadowRoot.querySelector(".hero");
    this._art = this.shadowRoot.querySelector(".art");
    this._button = this.shadowRoot.querySelector(".quick-feed");
    this._toolsKey = undefined;
    this._toolsData = undefined;
    this._dashboard = this.shadowRoot.querySelector(".wayne-dashboard");
    this._graph = undefined;
    if (this._compact) this.shadowRoot.querySelector(".compact-link").href = this._config.dashboard_path;
    else this._setupDashboard();
    for (const button of this.shadowRoot.querySelectorAll("button[data-mode]")) {
      button.addEventListener("click", () => this._change("mode", { mode: button.dataset.mode }, button));
    }
    this._button?.addEventListener("click", () => this._logFeed());
    this._render();
  }

  set hass(hass) {
    if (this._hass?.connected === false && hass.connected) this._toolsKey = undefined;
    this._hass = hass;
    this._render();
  }

  _setupDashboard() {
    this._tabs = [...this._dashboard.querySelectorAll("button[data-tab]")];
    for (const [index, tab] of this._tabs.entries()) {
      tab.addEventListener("click", () => this._showTab(tab.dataset.tab));
      tab.addEventListener("keydown", (event) => {
        const count = this._tabs.length;
        const keys = {
          ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count,
          Home: 0, End: count - 1,
        };
        if (keys[event.key] === undefined) return;
        event.preventDefault();
        const next = this._tabs[keys[event.key]];
        this._showTab(next.dataset.tab);
        next.focus();
      });
    }
    const shortcut = this._dashboard.querySelector("[data-open-tab]");
    shortcut.addEventListener("click", () => {
      this._showTab(shortcut.dataset.openTab);
      const panel = this._dashboard.querySelector(`[data-panel="${shortcut.dataset.focusPanel}"]`);
      if (panel) {
        panel.focus({ preventScroll: true });
        panel.scrollIntoView({ block: "nearest" });
      }
    });
    const graphSlot = this._dashboard.querySelector(".dashboard-graph");
    if (this._config.show_temperature_graph) {
      this._graph = graphSlot.querySelector("wayne-temperature-graph");
      this._graph.setConfig({
        entity: this._config.temperature_entity,
        status_entity: this._config.entity,
        title: this._config.graph_title ?? "Temperature, feeding and rise",
        hours_to_show: this._config.hours_to_show ?? 48,
        show_care_history: true,
      });
      graphSlot.hidden = false;
    } else {
      graphSlot.remove();
    }
    this._showTab("overview");
  }

  _showTab(id) {
    for (const tab of this._tabs) {
      const selected = tab.dataset.tab === id;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      this.shadowRoot.getElementById(tab.getAttribute("aria-controls")).hidden = !selected;
    }
  }

  getCardSize() {
    return this._compact ? 4 : 8;
  }

  getGridOptions() {
    return {
      columns: this._compact ? 6 : 12,
      rows: "auto",
      min_columns: this._compact ? 4 : 12,
    };
  }

  _text(selector, value) {
    const element = this.shadowRoot.querySelector(selector);
    if (element.textContent !== value) element.textContent = value;
  }

  _render() {
    if (!this._hass || !this._config || !this.isConnected) return;
    const entity = this._hass.states[this._config.entity];
    const temperature = this._hass.states[this._config.temperature_entity];
    const status = entity?.attributes ?? {};
    const mood = moods.has(entity?.state) ? entity.state : "neutral";
    if (this._hero.dataset.mood !== mood) {
      this._hero.dataset.mood = mood;
      this._art.src = new URL(`./wayne-${mood}.webp`, import.meta.url).href;
    }

    const feedConcern = feedingLabels[status.feeding];
    const pantry = temperatureLabels[status.temperature];
    const pantryWarning = ["cool", "warm"].includes(status.temperature);
    const concerns = [feedConcern, pantryWarning ? pantry : undefined].filter(Boolean);
    const headline = concerns.join(" · ") || (mood === "happy" ? "Looking good" : "Wayne’s status");
    this._text(".status", status.feeding ? headline : "Tracker unavailable");

    const hasReading = temperature && Number.isFinite(Number(temperature.state));
    let current = pantry ?? "Waiting for a temperature reading";
    const fridge = status.mode === "fridge";
    if (hasReading && !fridge) {
      const reading = this._hass.formatEntityState(temperature);
      current = pantryWarning && status.temperature_warning
        ? `${reading} · Temperature warning active` : reading;
    }
    this._text(".mode-pill", status.feeding ? (fridge ? "Fridge · Weekly feeding" : "Pantry · Daily feeding") : "");
    this._text(".current", current);
    this._text(".last-feed", status.last_feed ? dateLabel(status.last_feed, this._hass) : "No feedings logged");
    this._text(".next-feed", dateLabel(status.next_feed, this._hass));
    if (this._compact) {
      this._text(".last-ratio", status.last_ratio ?? "—");
      this._text(".last-rise", status.last_measured_rise_mm == null ? "—" : riseLabel(status.last_measured_rise_mm));
      return;
    }
    this._text(".feed-label", fridge && status.feeding !== "on_track" ? "Fridge feed due" : "Next scheduled feed");
    this._dashboard.dataset.dark = String(this._hass.themes?.darkMode === true);
    if (this._graph) {
      this._graph.trackerHistory = this._toolsData;
      this._graph.hass = this._hass;
    }
    this._text(".range", status.minimum_celsius == null
      ? "—" : `${status.minimum_celsius}–${status.maximum_celsius} °C`);
    this._text(".storage-description", fridge
      ? "Weekly feeding reminders · Pantry alerts paused"
      : "Daily feeding reminders · Pantry temperature alerts");
    for (const button of this.shadowRoot.querySelectorAll("button[data-mode]")) {
      const selected = button.dataset.mode === (status.mode ?? "pantry");
      button.setAttribute("aria-pressed", String(selected));
      button.disabled = this._changing || selected || !status.feeding;
    }
    const toolsKey = `${status.dashboard_revision ?? 0}/${status.config_revision ?? 0}`;
    if (status.feeding && this._toolsKey !== toolsKey) {
      this._toolsKey = toolsKey;
      this._loadTools();
    } else if (!status.feeding) {
      this._toolsKey = undefined;
    }
    this.shadowRoot.querySelector(".notifications").hidden = status.notifications === "ready";
    const button = this._hass.states[this._config.feed_button];
    this._button.disabled = this._logging || !button || button.state === "unavailable";
    const feeds = this._toolsData?.feeds ?? (status.recent_feedings ?? []).map((time) => ({time}));
    const rows = feeds.slice(0, 30).map((entry) => {
      const amounts = entry.amounts?.map((grams, index) => `${grams} g ${["starter", "flour", "water"][index]}`).join(" · ");
      return {
        time: dateLabel(entry.time, this._hass),
        details: [entry.ratio, amounts, entry.celsius == null ? "" : `${entry.celsius} °C`].filter(Boolean).join(" · "),
        rise: entry.rise_mm != null ? `${riseLabel(entry.rise_mm)} rise` : entry.height_start_mm != null ? `${entry.height_start_mm} mm start` : "",
      };
    });
    this._list(".feed-list", rows, "No feedings yet");
    this._list(".warning-list", (status.recent_warnings ?? []).map((warning) => {
      const label = warning.side === "warm" ? "Too warm" : "Too cool";
      return `${dateLabel(warning.time, this._hass)} · ${label} (${warning.celsius} °C)`;
    }), "No temperature warnings");
  }

  async _loadTools() {
    const request = ++this._toolsRequest;
    const root = this._dashboard;
    const feedback = this.shadowRoot.querySelector(".tools-feedback");
    if (!this._toolsData) {
      feedback.hidden = false;
      feedback.textContent = "Loading Wayne’s controls…";
    }
    try {
      const data = await this._hass.callWS({ type: "wayne_sourdough/dashboard" });
      if (request !== this._toolsRequest || !root.isConnected) return;
      this._toolsData = data;
      renderTools(root, data, (value) => dateLabel(value, this._hass),
        (action, payload, button) => this._change(action, payload, button),
        (payload, button) => this._write({type: "wayne_sourdough/settings", ...payload}, button),
        () => this._loadTools(), this._formState);
      if (!this._changing) feedback.hidden = true;
      this._render();
    } catch {
      if (request === this._toolsRequest) {
        feedback.hidden = false;
        feedback.textContent = "Wayne’s tools are unavailable. Refresh the dashboard to try again.";
      }
    }
  }

  _change(action, data, button) {
    return this._write({ type: "wayne_sourdough/change", action, data }, button);
  }

  async _write(message, button) {
    if (this._changing) return;
    this._changing = true;
    button.disabled = true;
    const feedback = this.shadowRoot.querySelector(".tools-feedback");
    feedback.hidden = false;
    feedback.textContent = "Saving…";
    const formKey = button.form?.dataset.form;
    try {
      await this._hass.callWS(message);
      if (formKey) {
        const form = this._dashboard.querySelector(`form[data-form="${formKey}"]`);
        if (form) form.dataset.discardDraft = "";
      }
      await this._loadTools();
      feedback.hidden = false;
      feedback.textContent = "Saved.";
    } catch (error) {
      feedback.hidden = false;
      feedback.textContent = error?.message || "Couldn’t save. Try again.";
    } finally {
      this._changing = false;
      button.disabled = false;
      this._render();
    }
  }

  _list(selector, entries, empty) {
    const list = this.shadowRoot.querySelector(selector);
    const items = entries.length ? entries : [empty];
    const signature = JSON.stringify(items);
    if (list.dataset.entries === signature) return;
    list.dataset.entries = signature;
    list.replaceChildren(...items.map((entry) => {
      const item = document.createElement("li");
      if (typeof entry === "string") item.textContent = entry;
      else {
        const time = document.createElement("strong");
        time.textContent = entry.time;
        item.append(time);
        if (entry.rise) {
          const rise = document.createElement("span");
          rise.className = "history-rise";
          rise.textContent = entry.rise;
          item.append(rise);
        }
        if (entry.details) {
          const details = document.createElement("span");
          details.className = "history-details";
          details.textContent = entry.details;
          item.append(details);
        }
      }
      return item;
    }));
  }

  async _logFeed() {
    if (this._logging) return;
    this._logging = true;
    this._render();
    const feedback = this.shadowRoot.querySelector(".feedback");
    feedback.hidden = false;
    feedback.textContent = "Saving feeding…";
    try {
      await this._hass.callService("button", "press", { entity_id: this._config.feed_button });
      feedback.textContent = "Feeding logged.";
    } catch {
      feedback.textContent = "Couldn’t log the feeding. Try again in a moment.";
    } finally {
      this._logging = false;
      this._render();
    }
  }
}

if (!customElements.get(cardType)) {
  customElements.define(cardType, WayneCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: cardType,
    name: "Wayne Sourdough Tracker",
    description: "Wayne’s care status, temperature, and feeding log.",
  });
}
