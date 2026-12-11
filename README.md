# Wayne Sourdough Tracker

Wayne is a Home Assistant integration for a pantry sourdough starter. Log a feeding with one tap, track the pantry temperature, and get Companion app notifications that open Wayne's dashboard. Wayne's expression reflects feeding and temperature conditions. The temperature graph shows the current ideal range across the history window.

## Install

1. In Home Assistant's Marketplace (HACS), open **Custom repositories**. Add `https://github.com/dylanhelp-cmyk/wayne-sourdough-tracker` as an **Integration**, download the latest release, and restart Home Assistant. A manual installation can copy the `custom_components/wayne_sourdough` directory into the Home Assistant configuration's `custom_components` directory before restarting.
2. In **Settings → Devices & services → Add integration**, add **Wayne Sourdough Tracker**. The pantry sensor and Companion app phone are optional during setup.
3. In **Settings → Dashboards → Resources**, add `/wayne_sourdough_assets/wayne-card.js` as a **JavaScript module**. If Resources is hidden, enable **Advanced mode** in your Home Assistant profile.
4. Create a new **Wayne** dashboard with URL `wayne-sourdough` and allow regular users to open it. In the dashboard's **Raw configuration editor**, use [the monitor configuration](dashboards/wayne.json). Home Assistant accepts JSON in this editor. If your entity IDs differ, use the IDs shown on Wayne's device page.
5. Add [the compact card](dashboards/compact.json) to your touchscreen's Home view. Select **Wayne Sourdough Tracker** in the card picker or paste the compact configuration into a manual card.

## Use Wayne

- Open the **Settings** tab on Wayne’s dashboard to save your usual feeding amounts. Home Assistant admins can also change the feed time, pantry sensor, temperature targets and Companion app phone there. A feed logged that day skips the pantry reminder.
- Use **Pantry / Fridge** on the dashboard to switch schedules. Fridge mode pauses pantry alerts and uses a weekly feed interval, starting when you put Wayne in the fridge or log a subsequent feed.
- Open **Feeding → Log a missed feeding** to add a past feed at its original time in Home Assistant’s timezone. Add weights and pantry temperature if you recorded them.
- In **Feeding → Track the rise**, choose any saved feed and enter the starter’s height just after feeding and at its peak, measured from the same point on the jar. Save the start first if Wayne is still rising. Wayne subtracts the starting height from the finished height. You can also rate the rise **Good**, **Average**, or **Poor**. The comparison groups both by feed ratio and temperature at feeding.
- Use **Bake plan** to work back from dough-mixing time. Wayne splits the starter needed for the recipe and the amount to keep into a feed based on the ratio. The rise and fridge lead times are editable estimates.
- Place a Home Assistant temperature sensor near the jar. The adjustable pantry target starts at 24–27 °C. Wayne shows a reading outside the target immediately and records a warning once it remains too warm or too cool for an hour. A brief excursion or a missing reading resets an unconfirmed warning. The 48-hour graph uses Home Assistant's Recorder and needs the Wayne temperature entity included in history.
- The graph shares one timeline across a 30-minute temperature average, stacked feeding weights and a measured rise line. Each rise is plotted at the time of its feeding. Hover or tap the graph for details. Use **Overview → Log a pantry reading** for a measurement you took yourself. Manual readings appear as dots, and the sensor drives the average and alerts.
- On the phone, sign in to the same Home Assistant server in the Companion app and allow notifications. Then choose the phone in Wayne's settings. To test the link manually, use the phone's `notify.mobile_app_…` action in **Developer tools → Actions** with a test message and set `url` (iOS) and `clickAction` (Android) to `/wayne-sourdough/monitor` in the notification data. The phone needs an available connection to Home Assistant when opening the link.
- Feeding and warning logs are kept in Home Assistant across restarts and updates. Removing the integration deletes its saved feeding and warning logs.

### Manage Wayne’s history

On Wayne’s device page, follow the **Wayne Sourdough Tracker** link in **Device info**, then select **Configure** and **Manage history**. Home Assistant administrators can review feedings, rise measurements and ratings, manual pantry readings, warnings, experiments, the current bake plan, and the usual feed amounts. Select individual records or several at a time, then confirm the permanent deletion.

**Temperature readings and recorded activity** links to Home Assistant History. It can clear Recorder history for individual Wayne entities, with an option to keep a number of recent days and an option to clear their stored statistics. The original pantry sensor keeps its own history.

Wayne is an unofficial fan project. The mascot is an original illustration inspired by *Letterkenny*.

## Develop

Run the integration tests on Linux with Python 3.14 and the matching Home Assistant test package.

```text
python -m pip install pytest-homeassistant==2026.11.3
python -c "import homeassistant, pytest; raise SystemExit(pytest.main())"
node --check custom_components/wayne_sourdough/frontend/wayne-card.js
```
