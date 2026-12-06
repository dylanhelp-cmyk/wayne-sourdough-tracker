const RATINGS = { good: "Good", average: "Average", poor: "Poor" };
const amountLabels = ["Starter", "Flour", "Water"];

export const toolsStyles = `
  .care-tools { margin-top: 1rem; }
  .care-tools h3 { margin: 0; font-size: 1rem; }
  .care-tools p { margin: 0.35rem 0 0.65rem; line-height: 1.4; }
  .care-tools summary { padding: 0.1rem 0; }
  .care-tools form, .care-tools .form-group { display: grid; gap: 0.7rem; }
  .care-tools form { margin: 0.6rem 0; }
  .care-tools label { display: block; }
  .care-tools input, .care-tools select {
    box-sizing: border-box; margin-top: 0.25rem; width: 100%; min-width: 0;
    min-height: 42px; padding: 0.4rem 0.5rem; font: inherit; color: var(--primary-text-color);
    color-scheme: light dark; background: var(--card-background-color, #303030);
    border: 1px solid var(--divider-color); border-radius: 8px;
  }
  .care-tools .form-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
  .care-tools button, .mode-switch button { min-height: 44px; }
  .care-tools .secondary-button, .mode-switch button {
    background: transparent; color: var(--primary-text-color);
    border: 1px solid var(--divider-color);
  }
  .care-tools button[aria-pressed="true"], .mode-switch button[aria-pressed="true"] {
    border-color: #b17950; background: #714224; color: #fff8ee;
  }
  .care-tools .actions, .mode-switch { display: flex; gap: 0.4rem; }
  .care-tools .comparison { max-height: 23rem; overflow: auto; }
  .comparison-row { padding: 0.65rem 0; border-bottom: 1px solid var(--divider-color); }
  .comparison-row .secondary { margin: 0.3rem 0 0; }
  .rating-bar { display: flex; height: 6px; border-radius: 8px; overflow: hidden; margin-top: 0.4rem; }
  .rating-bar .good { background: #5c9d63; }
  .rating-bar .average { background: #d39a40; }
  .rating-bar .poor { background: #ce705b; }
  .bake-steps { margin: 0 0 0.7rem; padding-left: 1.5rem; }
  .bake-steps li { padding-bottom: 0.4rem; }
  .tools-feedback { margin-top: 0.6rem; }
`;

function element(tag, label, classes) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  if (classes) node.className = classes;
  return node;
}

function panel(root, key, title, open) {
  const details = element("details");
  details.dataset.panel = key;
  details.open = open.has(key);
  details.append(element("summary", title));
  root.append(details);
  return details;
}

function field(label, controls) {
  const wrapper = element("label", label);
  wrapper.append(controls);
  return wrapper;
}

function input(type, name, value, constraints = {}) {
  const control = element("input");
  Object.assign(control, { type, name, value: value ?? "", required: true, ...constraints });
  return control;
}

function select(name, choices, selected) {
  const control = element("select");
  control.name = name;
  for (const [value, text] of choices) {
    const option = element("option", text);
    option.value = value;
    control.add(option);
  }
  if (selected != null) control.value = selected;
  return control;
}

function action(label, run, secondary = false) {
  const button = element("button", label, secondary ? "secondary-button" : undefined);
  button.type = "button";
  button.addEventListener("click", () => run(button));
  return button;
}

function form(label, onSubmit) {
  const node = element("form");
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    onSubmit(new FormData(node), event.submitter ?? node.querySelector('button[type="submit"]'));
  });
  const submit = element("button", label);
  submit.type = "submit";
  return { node, submit };
}

function amountsFields(values) {
  const row = element("div", undefined, "form-row");
  for (const [index, label] of amountLabels.entries()) {
    row.append(field(`${label} (g)`, input("number", label, values?.[index], { min: 0.1, max: 5000, step: 0.1 })));
  }
  return row;
}

function grams(data) {
  return amountLabels.map((name) => Number(data.get(name)));
}

function ratePanel(root, data, formatDate, change, state) {
  const ratings = element("section");
  ratings.append(element("h3", "How was the rise?"));
  if (!data.feeds.length) {
    ratings.append(element("p", "Log a feeding to rate its rise.", "secondary"));
    root.append(ratings);
    return;
  }
  const selected = data.feeds.some((item) => item.time === state.ratingFeed)
    ? state.ratingFeed : data.feeds[0].time;
  const feeds = select("rating-feed", data.feeds.map((entry) =>
    [entry.time, [formatDate(entry.time), entry.ratio, RATINGS[entry.rating]].filter(Boolean).join(" · ")]
  ), selected);
  const actions = element("div", undefined, "actions");
  const buttons = Object.entries(RATINGS).map(([rating, label]) => {
    const button = action(label, (source) => change("rate", {feed: feeds.value, rating}, source), true);
    button.dataset.rating = rating;
    actions.append(button);
    return button;
  });
  const update = () => {
    const result = data.feeds.find((entry) => entry.time === feeds.value)?.rating;
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.rating === result));
    }
  };
  feeds.addEventListener("change", () => { state.ratingFeed = feeds.value; update(); });
  const feedPicker = field("Feeding to rate", feeds);
  feedPicker.className = "secondary";
  ratings.append(feedPicker, element("p", "Rate the best rise you saw.", "secondary"), actions);
  root.append(ratings);
  update();
}

function experimentAndLog(root, data, change, open) {
  const log = panel(root, "amounts", "Log a feed with amounts", open);
  const feed = form("Log feeding", (values, button) => change("log", {
    amounts: grams(values), variant: values.get("variant") ?? "", experiment: data.active_experiment ?? "",
  }, button));
  feed.node.append(amountsFields(data.preset));
  const active = data.experiments[data.active_experiment];
  if (active) {
    feed.node.append(field(active.name, select("variant", [
      ["", "Regular feed"], ["a", active.a], ["b", active.b],
    ])));
  }
  feed.node.append(feed.submit);
  log.append(feed.node);

  const trials = panel(root, "experiments", "Feeding experiments", open);
  if (active) {
    trials.append(
      element("h3", active.name),
      element("p", `${active.a} vs ${active.b}. Choose a version when you log a feed with amounts.`, "secondary"),
      action("Finish experiment", (button) => change("experiment_finish", {experiment: data.active_experiment}, button), true),
    );
  } else {
    const start = form("Start experiment", (values, button) =>
      change("experiment_start", Object.fromEntries(values), button));
    start.node.append(
      field("Experiment name", input("text", "name", undefined, { maxLength: 60, placeholder: "Overnight feeding ratios" })),
      field("First version", input("text", "a", undefined, { maxLength: 60, placeholder: "1:2:2" })),
      field("Second version", input("text", "b", undefined, { maxLength: 60, placeholder: "1:4:4" })),
      start.submit,
    );
    trials.append(element("p", "Compare two versions. Keep the rest of the routine as similar as you can.", "secondary"), start.node);
  }
}

function comparisonPanel(root, data, open, state) {
  const comparison = panel(root, "comparison", "Compare rise, ratio and temperature", open);
  comparison.append(element("p", "Grouped by starter:flour:water and pantry temperature at feeding. The counts reflect the rises you rated.", "secondary"));
  const filter = select("experiment", [
    ["", "All feedings"], ...Object.entries(data.experiments).map(([id, trial]) => [id, trial.name]),
  ], state.comparison ?? "");
  if (Object.keys(data.experiments).length) comparison.append(field("Show", filter));
  const rows = element("div", undefined, "comparison");
  const render = () => {
    state.comparison = filter.value;
    const grouped = new Map();
    for (const result of data.comparison.groups) {
      if (filter.value && result.experiment !== filter.value) continue;
      const variant = filter.value ? result.variant : "";
      const key = [result.ratio, result.band, variant].join("|");
      const row = grouped.get(key) ?? { ...result, variant, good: 0, average: 0, poor: 0 };
      for (const rating of Object.keys(RATINGS)) row[rating] += result[rating];
      grouped.set(key, row);
    }
    rows.replaceChildren();
    if (!grouped.size) {
      rows.append(element("p", "Rate a feeding that has both recorded amounts and a pantry temperature to start the comparison.", "secondary"));
    }
    for (const row of grouped.values()) {
      const trial = data.experiments[filter.value];
      const item = element("div", undefined, "comparison-row");
      const caption = [trial?.[row.variant], row.ratio, `${row.band}–${row.band + 1.9} °C`].filter(Boolean).join(" · ");
      item.append(element("strong", caption));
      const total = row.good + row.average + row.poor;
      const bar = element("div", undefined, "rating-bar");
      bar.setAttribute("aria-hidden", "true");
      for (const rating of Object.keys(RATINGS)) {
        const segment = element("span", undefined, rating);
        segment.style.flexGrow = row[rating];
        bar.append(segment);
      }
      const counts = Object.entries(RATINGS).map(([key, label]) => `${label} ${row[key]}`).join(" · ");
      item.append(bar, element("p", `${total} rated · ${counts}`, "secondary"));
      rows.append(item);
    }
    if (!filter.value && data.comparison.incomplete) {
      rows.append(element("p", `${data.comparison.incomplete} rated feeds are missing amounts or pantry temperature.`, "secondary"));
    }
  };
  filter.addEventListener("change", render);
  comparison.append(rows);
  render();
}

function bakePanel(root, data, formatDate, change, open) {
  const planner = panel(root, "bake", "Plan a bake", open);
  const plan = data.plan;
  if (plan) {
    const steps = element("ol", undefined, "bake-steps");
    if (plan.take_out_at) steps.append(element("li", `${formatDate(plan.take_out_at)} · Take Wayne out of the fridge.`));
    steps.append(
      element("li", `${formatDate(plan.feed_at)} · Feed ${plan.amounts[0]} g starter, ${plan.amounts[1]} g flour and ${plan.amounts[2]} g water (${plan.ratio}).`),
      element("li", `${formatDate(plan.mix_at)} · Check the rise and bubbles. Set aside ${plan.reserve_grams} g and use ${plan.dough_grams} g if Wayne is ready.`),
    );
    planner.append(steps, action("Clear plan", (button) => change("plan_clear", {}, button), true));
  }
  const bake = form(plan ? "Replace bake plan" : "Make bake plan", (values, button) => {
    const ratio = String(values.get("ratio")).split(":").map((part) => Number(part.trim()));
    change("plan", {
      mix_at: values.get("mix_at"), parts: ratio,
      dough_grams: Number(values.get("dough_grams")), reserve_grams: Number(values.get("reserve_grams")),
      rise_hours: Number(values.get("rise_hours")), fridge_lead_hours: Number(values.get("fridge_lead_hours")),
    }, button);
  });
  const fridgeHours = input("number", "fridge_lead_hours", plan?.fridge_lead_hours ?? 12, { min: 0, max: 72, step: 0.5 });
  bake.node.append(
    field("When do you want to mix the dough?", input("datetime-local", "mix_at")),
    field("Starter needed for the dough (g)", input("number", "dough_grams", plan?.dough_grams, { min: 1, max: 5000 })),
    field("Starter to keep (g)", input("number", "reserve_grams", plan?.reserve_grams ?? 25, { min: 0, max: 5000 })),
    field("Feeding ratio (starter:flour:water)", input("text", "ratio", plan?.ratio ?? data.preset_ratio ?? "1:2:2", { pattern: "[0-9]+:[0-9]+:[0-9]+" })),
    field("Estimated hours from feed to mixing", input("number", "rise_hours", plan?.rise_hours ?? 8, { min: 1, max: 48, step: 0.5 })),
  );
  if (data.mode === "fridge") bake.node.append(field("Hours out of the fridge before feeding", fridgeHours));
  else {
    fridgeHours.type = "hidden";
    bake.node.append(fridgeHours);
  }
  bake.node.append(element("p", "Times use the Home Assistant timezone. Check Wayne’s rise before mixing.", "secondary"), bake.submit);
  planner.append(bake.node);
}

function settingsPanel(root, data, change, settings, refresh, open) {
  const area = panel(root, "settings", "Wayne’s settings", open);
  area.append(element("p", "Save the amounts you normally use. I fed Wayne will record them automatically.", "secondary"));
  const preset = form("Save usual feed", (values, button) => change("preset", { amounts: grams(values) }, button));
  preset.node.append(amountsFields(data.preset), preset.submit);
  area.append(preset.node);
  if (data.preset) area.append(action("Clear usual feed", (button) => change("preset", {}, button), true));
  const config = data.settings;
  if (!config) {
    area.append(element("p", "A Home Assistant administrator can change the schedule, sensors and phone.", "secondary"));
    return;
  }
  const setup = form("Save schedule and sensors", (values, button) => {
    const payload = Object.fromEntries(values);
    if (!payload.temperature_sensor) delete payload.temperature_sensor;
    settings(payload, button);
  });
  setup.node.append(
    field("Feed time", input("time", "daily_feed_time", config.daily_feed_time, {step: 1})),
    field("Pantry temperature sensor", select("temperature_sensor", [["", "No sensor"], ...Object.entries(config.sensors)], config.temperature_sensor)),
    field("Lower pantry target (°C)", input("number", "min_temperature", config.min_temperature, { step: "any" })),
    field("Upper pantry target (°C)", input("number", "max_temperature", config.max_temperature, { step: "any" })),
    field("Companion app phone", select("phone", [["", "No phone"], ...Object.entries(config.phones)], config.phone)),
    setup.submit,
  );
  area.append(setup.node, action("Refresh device choices", refresh, true));
}

export function renderTools(root, data, formatDate, change, settings, refresh, state) {
  const open = new Set([...root.querySelectorAll("details[open][data-panel]")].map((node) => node.dataset.panel));
  root.replaceChildren();
  ratePanel(root, data, formatDate, change, state);
  experimentAndLog(root, data, change, open);
  comparisonPanel(root, data, open, state);
  bakePanel(root, data, formatDate, change, open);
  settingsPanel(root, data, change, settings, refresh, open);
}
