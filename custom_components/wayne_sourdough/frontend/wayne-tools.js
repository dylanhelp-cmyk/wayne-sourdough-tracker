const RATINGS = { good: "Good", average: "Average", poor: "Poor" };
const amountLabels = ["Starter", "Flour", "Water"];

export function riseLabel(value) {
  return `${value > 0 ? "+" : ""}${Number(value.toFixed(1))} mm`;
}

export const toolsStyles = `
  .care-tools form { display: grid; gap: 0.85em; margin: 0.65em 0 0; }
  .care-tools label { display: block; min-width: 0; color: var(--wayne-ink); font-weight: 650; font-size: 0.88em; }
  .care-tools button[type="submit"] { justify-self: start; }
  .care-tools input, .care-tools select {
    box-sizing: border-box; margin-top: 0.32em; width: 100%; min-width: 0;
    min-height: max(44px, 2.7em); padding: 0.48em; font: inherit; font-size: max(16px, 1em);
    font-weight: 500; color: var(--wayne-ink); background: var(--wayne-sheet);
    border: 1px solid var(--wayne-line); border-radius: 0.6rem;
  }
  .care-tools .form-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5em; }
  .care-tools .form-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.65em; }
  .care-tools .actions { margin-top: 0.65em; }
  .care-tools .comparison { max-height: 23rem; overflow: auto; }
  .comparison-row { padding: 0.65em 0; border-bottom: 1px solid var(--wayne-line); }
  .comparison-row .secondary { margin: 0.3em 0 0; }
  .rating-bar { display: flex; height: 0.42em; border-radius: 8px; overflow: hidden; margin-top: 0.45em; }
  .rating-bar .good { background: #5c9d63; }
  .rating-bar .average { background: #d39a40; }
  .rating-bar .poor { background: #ce705b; }
  .bake-steps { margin: 0.75em 0 0.8em; padding-left: 1.4em; }
  .bake-steps li { padding: 0.55em 0 0.6em 0.1em; }
  .bake-steps li + li { border-top: 1px solid var(--wayne-line); }
  .bake-steps time { display: block; font-weight: 700; margin-bottom: 0.2em; }
  .care-tools [data-panel="usual-feed"] > .secondary-button,
  .care-tools [data-panel="monitoring"] > .secondary-button { margin-top: 0.75em; }
`;

function element(tag, label, classes) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  if (classes) node.className = classes;
  return node;
}

function panel(root, key, title) {
  const section = element("section", undefined, "dashboard-panel");
  section.dataset.panel = key;
  section.tabIndex = -1;
  section.append(element("h2", title));
  root.append(section);
  return section;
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

function form(key, label, onSubmit) {
  const node = element("form");
  node.dataset.form = key;
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    onSubmit(new FormData(node), event.submitter ?? node.querySelector('button[type="submit"]'));
  });
  const submit = element("button", label);
  submit.type = "submit";
  return { node, submit };
}

function amountsFields(values, required = true) {
  const row = element("div", undefined, "form-row");
  for (const [index, label] of amountLabels.entries()) {
    row.append(field(`${label} (g)`, input("number", label, values?.[index], { min: 0.1, max: 5000, step: 0.1, required })));
  }
  return row;
}

function grams(data) {
  return amountLabels.map((name) => Number(data.get(name)));
}

function ratePanel(root, data, formatDate, change, state) {
  const ratings = panel(root, "rise", "Track the rise");
  if (!data.feeds.length) {
    ratings.append(element("p", "Log a feeding to measure or rate its rise.", "secondary"));
    return;
  }
  const selected = data.feeds.some((item) => item.time === state.ratingFeed)
    ? state.ratingFeed : data.feeds[0].time;
  const feeds = select("rating-feed", data.feeds.map((entry) =>
    [entry.time, [formatDate(entry.time), entry.ratio, entry.rise_mm == null ? null : riseLabel(entry.rise_mm), RATINGS[entry.rating]].filter(Boolean).join(" · ")]
  ), selected);
  const measurement = form("rise", "Save measurement", (values, button) => {
    const finish = values.get("height_finish_mm");
    change("measure_rise", {
      feed: feeds.value, height_start_mm: Number(values.get("height_start_mm")),
      ...(finish === "" ? {} : {height_finish_mm: Number(finish)}),
    }, button);
  });
  const start = input("number", "height_start_mm", undefined, {min: 0, max: 2000, step: 0.1});
  const finish = input("number", "height_finish_mm", undefined, {min: 0, max: 2000, step: 0.1, required: false});
  const fields = element("div", undefined, "form-pair");
  fields.append(field("Starting height (mm)", start), field("Finished height (mm)", finish));
  const result = element("p", undefined, "secondary");
  const preview = () => {
    result.textContent = start.value !== "" && finish.value !== ""
      ? `Net rise ${riseLabel(Number(finish.value) - Number(start.value))}`
      : "Measure from the same point on the jar. You can save the starting height first.";
  };
  measurement.node.addEventListener("input", preview);
  measurement.node.append(fields, result, measurement.submit);
  const actions = element("div", undefined, "actions");
  const buttons = Object.entries(RATINGS).map(([rating, label]) => {
    const button = action(label, (source) => change("rate", {feed: feeds.value, rating}, source), true);
    button.dataset.rating = rating;
    actions.append(button);
    return button;
  });
  const update = () => {
    const entry = data.feeds.find((entry) => entry.time === feeds.value);
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.rating === entry?.rating));
    }
    start.value = entry?.height_start_mm ?? "";
    finish.value = entry?.height_finish_mm ?? "";
    start.dataset.savedValue = start.value;
    finish.dataset.savedValue = finish.value;
    preview();
  };
  feeds.addEventListener("change", () => { state.ratingFeed = feeds.value; update(); });
  ratings.append(field("Feeding to track", feeds), measurement.node,
    element("p", "You can also rate the best rise you saw.", "secondary"), actions);
  update();
}

function logPanel(root, data, change) {
  const log = panel(root, "amounts", "Log a feed with amounts");
  const feed = form("amounts", "Log feeding", (values, button) => change("log", {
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
}

function pastFeedingPanel(root, change) {
  const area = panel(root, "past-feed", "Log a missed feeding");
  const note = element("p", "Use the original time. Leave measurements blank if you didn’t take them.", "secondary");
  const error = element("span", undefined, "secondary");
  error.setAttribute("role", "status");
  const feed = form("past-feed", "Save past feeding", (values, button) => {
    const entered = amountLabels.filter((name) => values.get(name) !== "");
    if (entered.length && entered.length !== amountLabels.length) {
      error.textContent = "Enter all three weights or leave them all blank.";
      return;
    }
    const celsius = values.get("celsius");
    change("log_past", {
      at: values.get("at"), ...(entered.length ? {amounts: grams(values)} : {}),
      ...(celsius === "" ? {} : {celsius: Number(celsius)}),
    }, button);
  });
  feed.node.addEventListener("input", () => { error.textContent = ""; });
  feed.node.append(field("Feeding date and time", input("datetime-local", "at")), amountsFields(undefined, false),
    field("Pantry temperature at feeding (°C)", input("number", "celsius", undefined, {min: -50, max: 100, step: 0.1, required: false})),
    error, feed.submit);
  area.append(note, feed.node);
}

function temperaturePanel(root, data, formatDate, change) {
  const area = panel(root, "manual-temperature", "Log a pantry reading");
  const reading = form("manual-temperature", "Save reading", (values, button) => change("log_temperature", {
    at: values.get("at"), celsius: Number(values.get("celsius")),
  }, button));
  reading.node.append(field("Reading date and time", input("datetime-local", "at")),
    field("Temperature (°C)", input("number", "celsius", undefined, {min: -50, max: 100, step: 0.1})), reading.submit);
  area.append(element("p", "Add a reading you took yourself. Use Home Assistant’s local time.", "secondary"), reading.node);
  if (data.manual_temperatures?.length) {
    const list = element("ul", undefined, "entry-list");
    for (const point of data.manual_temperatures.slice(0, 3)) {
      list.append(element("li", `${formatDate(point.time)} · ${point.celsius} °C`));
    }
    area.append(list);
  }
}

function experimentPanel(root, data, change) {
  const trials = panel(root, "experiments", "Feeding experiments");
  const active = data.experiments[data.active_experiment];
  if (active) {
    trials.append(
      element("h3", active.name),
      element("p", `${active.a} vs ${active.b}. Choose a version when you log a feed with amounts.`, "secondary"),
      action("Finish experiment", (button) => change("experiment_finish", {experiment: data.active_experiment}, button), true),
    );
  } else {
    const start = form("experiment", "Start experiment", (values, button) =>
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

function comparisonPanel(root, data, state) {
  const comparison = panel(root, "comparison", "Compare rise, ratio and temperature");
  comparison.append(element("p", "Compares measured rise and ratings by starter:flour:water and pantry temperature at feeding.", "secondary"));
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
      const row = grouped.get(key) ?? { ...result, variant, good: 0, average: 0, poor: 0, measured: 0, riseTotal: 0 };
      for (const rating of Object.keys(RATINGS)) row[rating] += result[rating];
      row.measured += result.measured ?? 0;
      row.riseTotal += result.rise_total_mm ?? 0;
      grouped.set(key, row);
    }
    rows.replaceChildren();
    if (!grouped.size) {
      rows.append(element("p", "Measure or rate a feeding with recorded amounts and a pantry temperature to start the comparison.", "secondary"));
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
      if (row.measured) item.append(element("p", `${riseLabel(row.riseTotal / row.measured)} average rise · ${row.measured} measured`, "secondary"));
      if (total) item.append(bar, element("p", `${total} rated · ${counts}`, "secondary"));
      rows.append(item);
    }
    if (!filter.value && data.comparison.incomplete) {
      rows.append(element("p", `${data.comparison.incomplete} feeds with rise data are missing amounts or pantry temperature.`, "secondary"));
    }
  };
  filter.addEventListener("change", render);
  comparison.append(rows);
  render();
}

function bakePanel(root, data, formatDate, change) {
  const plan = data.plan;
  if (plan) {
    const timeline = panel(root, "bake-timeline", "Your bake plan");
    const steps = element("ol", undefined, "bake-steps");
    const step = (at, instruction) => {
      const item = element("li");
      const time = element("time", formatDate(at));
      time.dateTime = at;
      item.append(time, document.createTextNode(instruction));
      return item;
    };
    if (plan.take_out_at) steps.append(step(plan.take_out_at, "Take Wayne out of the fridge."));
    steps.append(
      step(plan.feed_at, `Feed ${plan.amounts[0]} g starter, ${plan.amounts[1]} g flour and ${plan.amounts[2]} g water (${plan.ratio}).`),
      step(plan.mix_at, `Check the rise and bubbles. Set aside ${plan.reserve_grams} g and use ${plan.dough_grams} g if Wayne is ready.`),
    );
    timeline.append(steps, action("Clear plan", (button) => change("plan_clear", {}, button), true));
  }
  const planner = panel(root, "bake", "Plan a bake");
  const bake = form("bake", plan ? "Replace bake plan" : "Make bake plan", (values, button) => {
    const ratio = String(values.get("ratio")).split(":").map((part) => Number(part.trim()));
    change("plan", {
      mix_at: values.get("mix_at"), parts: ratio,
      dough_grams: Number(values.get("dough_grams")), reserve_grams: Number(values.get("reserve_grams")),
      rise_hours: Number(values.get("rise_hours")), fridge_lead_hours: Number(values.get("fridge_lead_hours")),
    }, button);
  });
  const fridgeHours = input("number", "fridge_lead_hours", plan?.fridge_lead_hours ?? 12, { min: 0, max: 72, step: 0.5 });
  const quantities = element("div", undefined, "form-pair");
  quantities.append(
    field("Starter for dough (g)", input("number", "dough_grams", plan?.dough_grams, { min: 1, max: 5000 })),
    field("Starter to keep (g)", input("number", "reserve_grams", plan?.reserve_grams ?? 25, { min: 0, max: 5000 })),
  );
  bake.node.append(
    field("When do you want to mix the dough?", input("datetime-local", "mix_at")),
    quantities,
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

function settingsPanel(root, data, change, settings, refresh) {
  const usual = panel(root, "usual-feed", "Usual feed");
  usual.append(element("p", "I fed Wayne records these amounts automatically.", "secondary"));
  const preset = form("preset", "Save usual feed", (values, button) => change("preset", { amounts: grams(values) }, button));
  preset.node.append(amountsFields(data.preset), preset.submit);
  usual.append(preset.node);
  if (data.preset) usual.append(action("Clear usual feed", (button) => change("preset", {}, button), true));
  const area = panel(root, "monitoring", "Schedule and sensors");
  const config = data.settings;
  if (!config) {
    area.append(element("p", "A Home Assistant administrator can change the schedule, sensors and phone.", "secondary"));
    return;
  }
  const setup = form("settings", "Save schedule and sensors", (values, button) => {
    const payload = Object.fromEntries(values);
    if (!payload.temperature_sensor) delete payload.temperature_sensor;
    settings(payload, button);
  });
  const limits = element("div", undefined, "form-pair");
  limits.append(
    field("Lower pantry target (°C)", input("number", "min_temperature", config.min_temperature, { step: "any" })),
    field("Upper pantry target (°C)", input("number", "max_temperature", config.max_temperature, { step: "any" })),
  );
  setup.node.append(
    field("Feed time", input("time", "daily_feed_time", config.daily_feed_time, {step: 1})),
    field("Pantry temperature sensor", select("temperature_sensor", [["", "No sensor"], ...Object.entries(config.sensors)], config.temperature_sensor)),
    limits,
    field("Companion app phone", select("phone", [["", "No phone"], ...Object.entries(config.phones)], config.phone)),
    setup.submit,
  );
  area.append(setup.node, action("Refresh device choices", refresh, true));
}

export function renderTools(root, data, formatDate, change, settings, refresh, state) {
  const forms = [...root.querySelectorAll("form[data-form]")];
  const active = root.getRootNode().activeElement;
  const drafts = new Map(forms.map((node) => [
    node.dataset.form,
    new Map(node.dataset.discardDraft === undefined
      ? [...node.querySelectorAll("[name]")].filter((control) => control.value !== control.dataset.savedValue)
        .map((control) => [control.name, control.value])
      : []),
  ]));
  const blocks = root.querySelectorAll("[data-tools]");
  for (const block of blocks) block.replaceChildren();
  const [temperature, feeding, bake, preferences] = blocks;
  temperaturePanel(temperature, data, formatDate, change);
  logPanel(feeding, data, change);
  ratePanel(feeding, data, formatDate, change, state);
  pastFeedingPanel(feeding, change);
  experimentPanel(feeding, data, change);
  comparisonPanel(feeding, data, state);
  bakePanel(bake, data, formatDate, change);
  settingsPanel(preferences, data, change, settings, refresh);

  for (const node of root.querySelectorAll("form[data-form]")) {
    const draft = drafts.get(node.dataset.form);
    for (const control of node.querySelectorAll("[name]")) {
      control.dataset.savedValue = control.value;
      const value = draft?.get(control.name);
      if (value !== undefined && (control.tagName !== "SELECT" ||
          [...control.querySelectorAll("option")].some((option) => option.value === value))) {
        control.value = value;
      }
      if (active?.form?.dataset.form === node.dataset.form && active.name === control.name) {
        control.focus({ preventScroll: true });
      }
    }
    if (node.dataset.form === "rise") node.dispatchEvent(new Event("input"));
  }
}
