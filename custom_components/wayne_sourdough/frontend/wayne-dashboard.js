const tabs = [
  ["overview", "Overview", "mdi:view-dashboard-outline"],
  ["feeding", "Feeding", "mdi:scale"],
  ["bake", "Bake plan", "mdi:calendar-clock"],
  ["settings", "Settings", "mdi:tune-variant"],
];

export const dashboardMarkup = `
  <div class="wayne-dashboard">
    <header class="hero dashboard-hero">
      <div class="hero-copy">
        <p class="mode-pill"></p>
        <h1>Wayne</h1>
        <p class="status"></p>
        <div class="hero-actions">
          <button class="quick-feed" type="button"><ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>I fed Wayne</button>
          <button class="hero-secondary" data-open-tab="feeding" data-focus-panel="amounts" type="button">Log with amounts</button>
        </div>
      </div>
      <div class="hero-portrait"><img class="art" alt="" width="320" height="320"></div>
    </header>
    <dl class="metrics">
      <div><dt>Last fed</dt><dd class="last-feed"></dd></div>
      <div><dt class="feed-label">Next scheduled feed</dt><dd class="next-feed"></dd></div>
      <div><dt>Pantry temperature</dt><dd class="current"></dd></div>
    </dl>
    <nav class="dashboard-nav" aria-label="Wayne dashboard">
      <div class="tab-list" role="tablist" aria-label="Wayne sections">
        ${tabs.map(([id, label, icon]) => `<button type="button" id="tab-${id}" role="tab" data-tab="${id}"
          aria-controls="panel-${id}" aria-selected="false" tabindex="-1"><ha-icon icon="${icon}" aria-hidden="true"></ha-icon><span>${label}</span></button>`).join("")}
      </div>
    </nav>
    <div class="dashboard-messages">
      <p class="feedback dashboard-message" role="status" hidden></p>
      <p class="tools-feedback dashboard-message" role="status" hidden></p>
    </div>
    <section id="panel-overview" class="dashboard-pane" role="tabpanel" aria-labelledby="tab-overview">
      <div class="overview-grid">
        <div class="dashboard-graph" hidden><wayne-temperature-graph></wayne-temperature-graph></div>
        <div class="overview-side">
          <section class="dashboard-panel">
            <h2>Storage</h2>
            <p class="secondary storage-description"></p>
            <div class="mode-switch" role="group" aria-label="Wayne’s storage">
              <button type="button" class="secondary-button" data-mode="pantry" aria-pressed="false">Pantry</button>
              <button type="button" class="secondary-button" data-mode="fridge" aria-pressed="false">Fridge</button>
            </div>
            <dl class="pantry-limit"><div><dt>Ideal pantry range</dt><dd class="range"></dd></div></dl>
            <p class="secondary notifications" hidden>Phone notifications awaiting setup</p>
          </section>
          <section class="dashboard-panel">
            <h2>Recent temperature warnings</h2>
            <ul class="warning-list entry-list"></ul>
          </section>
        </div>
      </div>
    </section>
    <section id="panel-feeding" class="dashboard-pane" role="tabpanel" aria-labelledby="tab-feeding" hidden>
      <div class="care-tools tools-grid" data-tools="feeding"></div>
      <section class="dashboard-panel feed-history">
        <h2>Recent feedings</h2><ul class="feed-list entry-list"></ul>
      </section>
      <div class="care-tools tools-grid" data-tools="experiments"></div>
    </section>
    <section id="panel-bake" class="dashboard-pane" role="tabpanel" aria-labelledby="tab-bake" hidden>
      <div class="care-tools tools-grid" data-tools="bake"></div>
    </section>
    <section id="panel-settings" class="dashboard-pane" role="tabpanel" aria-labelledby="tab-settings" hidden>
      <div class="care-tools tools-grid settings-grid" data-tools="settings"></div>
    </section>
  </div>`;

export const dashboardStyles = `
  .wayne-dashboard {
    --wayne-ink: #302319; --wayne-muted: #655448; --wayne-surface: #fffaf2;
    --wayne-sheet: #f1e8da; --wayne-line: #d9cbbc; --wayne-action: #704225;
    --wayne-action-text: #fffaf2; --wayne-focus: #285f51; --wayne-selected: #e4ecdf;
    --wayne-selected-ink: #234638;
    --wayne-plot-rise: #744ba1; --wayne-feed-starter: #784a40; --wayne-feed-flour: #c58a38; --wayne-feed-water: #427893;
    box-sizing: border-box; container-type: inline-size; width: min(100%, 90rem);
    padding: clamp(0.6rem, 2.4vw, 2rem); margin: 0 auto;
    font-size: 1rem; line-height: 1.45; color: var(--wayne-ink);
    color-scheme: light;
  }
  .wayne-dashboard[data-dark="true"] {
    --wayne-ink: #fff1df; --wayne-muted: #dbbfaa; --wayne-surface: #352c25;
    --wayne-sheet: #41352a; --wayne-line: #675448; --wayne-action: #f0bc8b;
    --wayne-action-text: #342014; --wayne-focus: #b6dfc3; --wayne-selected: #394e42;
    --wayne-selected-ink: #dbf2df; color-scheme: dark;
    --wayne-plot-rise: #d5aaff; --wayne-feed-starter: #aa9483; --wayne-feed-flour: #ecbc79; --wayne-feed-water: #70b8df;
  }
  @media (orientation: portrait) and (min-width: 1500px) {
    .wayne-dashboard { width: min(94%, 108rem); font-size: clamp(1.15rem, 1vw, 1.5rem); }
  }
  .wayne-dashboard *, .wayne-dashboard *::before, .wayne-dashboard *::after { box-sizing: border-box; }
  .wayne-dashboard .dashboard-hero {
    isolation: isolate; position: relative; display: grid; overflow: hidden;
    grid-template-columns: minmax(0, 1fr) minmax(5.5rem, 32%); align-items: center;
    gap: clamp(0.45rem, 2.8cqi, 2rem); min-height: 12rem;
    padding: clamp(1rem, 4cqi, 3.7rem); color: #39251a; border-radius: 1.45rem;
    background: radial-gradient(ellipse at 93% 15%, #fbf3df 0%, transparent 68%), linear-gradient(120deg, #f8e9d0, #e8c9a3);
  }
  .wayne-dashboard .dashboard-hero[data-mood="happy"] {
    background: radial-gradient(ellipse at 93% 15%, #f6f5e5 0%, transparent 70%), linear-gradient(120deg, #e8efd9, #c5d8bc);
  }
  .wayne-dashboard .dashboard-hero[data-mood="angry"] {
    background: radial-gradient(ellipse at 93% 15%, #fff4e5 0%, transparent 70%), linear-gradient(120deg, #f5dfce, #e9bcaa);
  }
  .wayne-dashboard .dashboard-hero h1 {
    margin: 0.25rem 0 0; font: 700 clamp(2.65rem, 8cqi, 6.2rem)/0.96 Georgia, serif; letter-spacing: -0.035em;
  }
  .wayne-dashboard .dashboard-hero .status {
    margin: 0.6rem 0 0; font-size: clamp(0.9rem, 2.5cqi, 1.35em); line-height: 1.3;
  }
  .wayne-dashboard .dashboard-hero .mode-pill {
    margin: 0; width: fit-content; border: 1px solid #9d6b4a55; border-radius: 20px;
    padding: 0.24em 0.66em; background: #fff8ec9c; font-size: 0.77em; font-weight: 700;
  }
  .wayne-dashboard .hero-portrait { position: relative; justify-self: center; width: 100%; max-width: 18rem; }
  .wayne-dashboard .hero-portrait::before {
    content: ""; position: absolute; z-index: -1; inset: 2%; border-radius: 50%;
    background: #fff6e780; border: 1px solid #a6755330; box-shadow: 0 0 0 0.7rem #fff8ea50;
  }
  .wayne-dashboard .hero-portrait .art {
    display: block; position: relative; width: 100%; height: auto; aspect-ratio: 1;
    filter: drop-shadow(0 0.4rem 0.75rem #6d381a30);
  }
  .wayne-dashboard .hero-actions, .wayne-dashboard .mode-switch, .wayne-dashboard .actions {
    display: flex; gap: 0.55rem; flex-wrap: wrap;
  }
  .wayne-dashboard .hero-actions { margin-top: clamp(0.8rem, 2.5cqi, 1.6rem); }
  .wayne-dashboard button {
    display: inline-flex; align-items: center; justify-content: center; gap: 0.42em;
    min-height: max(44px, 2.75em); width: auto; padding: 0.45em 0.85em;
    color: var(--wayne-action-text); background: var(--wayne-action);
    font: 700 0.94em/1.2 var(--primary-font-family, system-ui, sans-serif);
    border: 1px solid transparent; border-radius: 0.7rem; text-align: center;
  }
  .wayne-dashboard button:focus-visible, .wayne-dashboard input:focus-visible, .wayne-dashboard select:focus-visible {
    outline: 3px solid var(--wayne-focus); outline-offset: 2px;
  }
  .wayne-dashboard button:hover:not(:disabled) { filter: brightness(1.08); }
  .wayne-dashboard button ha-icon { --mdc-icon-size: 1.2em; flex: 0 0 auto; }
  .wayne-dashboard .quick-feed { color: #fffaf2; background: #664125; }
  .wayne-dashboard .hero-secondary { color: #51352a; background: #fff8ec8c; border-color: #9d6b4a75; }
  .wayne-dashboard .secondary-button { background: transparent; color: var(--wayne-ink); border-color: var(--wayne-line); }
  .wayne-dashboard button[aria-pressed="true"] {
    background: var(--wayne-selected); color: var(--wayne-selected-ink); border-color: var(--wayne-focus);
    opacity: 1;
  }
  .wayne-dashboard .metrics {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: clamp(0.38rem, 1.5cqi, 0.8rem);
    margin: clamp(0.55rem, 1.7cqi, 1rem) 0;
  }
  .wayne-dashboard .metrics div {
    padding: clamp(0.52rem, 1.9cqi, 1.05rem); background: var(--wayne-surface);
    border: 1px solid var(--wayne-line); border-radius: 0.8rem;
  }
  .wayne-dashboard dt { font-size: 0.75em; color: var(--wayne-muted); line-height: 1.25; }
  .wayne-dashboard dd { font-size: 0.94em; line-height: 1.35; overflow-wrap: anywhere; }
  .wayne-dashboard .dashboard-nav {
    padding: 0.3rem; margin-bottom: 0.7rem; border: 1px solid var(--wayne-line);
    background: var(--wayne-sheet); border-radius: 0.95rem;
  }
  .wayne-dashboard .tab-list { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.22rem; }
  .wayne-dashboard .tab-list button { padding-inline: 0.4em; background: transparent; color: var(--wayne-muted); }
  .wayne-dashboard .tab-list button[aria-selected="true"] {
    background: var(--wayne-surface); color: var(--wayne-ink); border-color: var(--wayne-line);
    box-shadow: 0 1px 3px #34251616;
  }
  .wayne-dashboard .dashboard-pane { margin: clamp(0.55rem, 1.8cqi, 1.15rem) 0 0; }
  .wayne-dashboard .overview-grid, .wayne-dashboard .overview-side, .wayne-dashboard .tools-grid {
    display: grid; gap: clamp(0.6rem, 1.6cqi, 1.15rem); align-items: start;
  }
  .wayne-dashboard .dashboard-panel {
    background: var(--wayne-surface); color: var(--wayne-ink); border: 1px solid var(--wayne-line);
    border-radius: 1.05rem; min-width: 0; padding: clamp(0.95rem, 2.3cqi, 1.65rem);
  }
  .wayne-dashboard .dashboard-panel h2 { margin: 0; font: 700 clamp(1.25rem, 3cqi, 1.7em)/1.15 Georgia, serif; }
  .wayne-dashboard .dashboard-panel h3 { margin: 0.85em 0 0.3em; font-size: 1em; }
  .wayne-dashboard .dashboard-panel p { margin: 0.45em 0 0.85em; }
  .wayne-dashboard .secondary { color: var(--wayne-muted); font-size: 0.86em; }
  .wayne-dashboard .mode-switch button, .wayne-dashboard .actions button { flex: 1 1 0; }
  .wayne-dashboard .pantry-limit { display: block; margin: 0; }
  .wayne-dashboard .pantry-limit div { padding: 0; border: 0; }
  .wayne-dashboard .entry-list { list-style: none; padding: 0; margin: 0.6em 0 0; }
  .wayne-dashboard .entry-list li { padding: 0.42em 0; font-size: 0.85em; overflow-wrap: anywhere; }
  .wayne-dashboard .entry-list li + li { border-top: 1px solid var(--wayne-line); }
  .wayne-dashboard .warning-list { max-height: 13em; overflow: auto; }
  .wayne-dashboard #panel-feeding { display: grid; gap: clamp(0.6rem, 1.6cqi, 1.15rem); }
  .wayne-dashboard #panel-feeding .tools-grid { align-items: stretch; }
  .wayne-dashboard #panel-feeding .dashboard-panel > h2 { margin-bottom: 0.65em; }
  .wayne-dashboard #panel-feeding .feed-list { max-height: 18em; overflow: auto; }
  .wayne-dashboard .feed-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .2em .8em; padding: .65em 0; }
  .wayne-dashboard .history-details { grid-column: 1 / -1; color: var(--wayne-muted); }
  .wayne-dashboard .history-rise { color: var(--wayne-plot-rise); font-weight: 650; }
  .wayne-dashboard #panel-feeding .form-pair, .wayne-dashboard #panel-feeding .form-row { align-items: end; }
  .wayne-dashboard .dashboard-message {
    margin: 0.5em 0; padding: 0.55em 0.85em; border-radius: 0.65em;
    background: var(--wayne-surface); color: var(--wayne-ink); border: 1px solid var(--wayne-line);
  }
  .wayne-dashboard .dashboard-messages { position: sticky; top: 0.4rem; z-index: 2; }
  .wayne-dashboard .dashboard-graph {
    --ha-card-background: var(--wayne-surface); --card-background-color: var(--wayne-surface);
    --ha-card-border-radius: 1.05rem; --ha-card-border-color: var(--wayne-line);
    --primary-text-color: var(--wayne-ink); --secondary-text-color: var(--wayne-muted);
    --divider-color: var(--wayne-line); --wayne-plot-limit: var(--wayne-focus);
    --wayne-plot-reading: var(--wayne-action);
  }
  @container (min-width: 740px) {
    .wayne-dashboard .overview-grid:has(.dashboard-graph:not([hidden])) { grid-template-columns: minmax(0, 1.65fr) minmax(16rem, 1fr); }
    .wayne-dashboard .tools-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wayne-dashboard [data-tools="bake"] { grid-template-columns: minmax(0, 1fr); }
    .wayne-dashboard [data-tools="bake"]:has([data-panel="bake-timeline"]) { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); }
  }
  @container (max-width: 480px) {
    .wayne-dashboard .tab-list button { flex-direction: column; min-height: 3.2rem; font-size: 0.79em; gap: 0.27rem; }
    .wayne-dashboard .hero-actions button { font-size: 0.84em; padding-inline: 0.6em; }
    .wayne-dashboard .metrics dd { font-size: 0.82em; }
  }
`;
