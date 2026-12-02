# Wayne Sourdough Tracker

Wayne is a Home Assistant integration for a pantry sourdough starter. Log a feeding with one tap, track the pantry temperature, and get Companion app notifications that open Wayne's dashboard. Wayne's expression reflects feeding and temperature conditions.

## Install

1. In Home Assistant's Marketplace (HACS), open **Custom repositories**. Add `https://github.com/dylanhelp-cmyk/wayne-sourdough-tracker` as an **Integration**, download the latest release, and restart Home Assistant. A manual installation can copy the `custom_components/wayne_sourdough` directory into the Home Assistant configuration's `custom_components` directory before restarting.
2. In **Settings → Devices & services → Add integration**, add **Wayne Sourdough Tracker**. The pantry sensor and Companion app phone are optional during setup.
3. In **Settings → Dashboards → Resources**, add `/wayne_sourdough_assets/wayne-card.js` as a **JavaScript module**. If Resources is hidden, enable **Advanced mode** in your Home Assistant profile.
4. Create a new **Wayne** dashboard with URL `wayne-sourdough` and allow regular users to open it. In the dashboard's **Raw configuration editor**, use [the monitor configuration](dashboards/wayne.json). Home Assistant accepts JSON in this editor. If your entity IDs differ, use the IDs shown on Wayne's device page.
5. Add [the compact card](dashboards/compact.json) to your touchscreen's Home view. Select **Wayne Sourdough Tracker** in the card picker or paste the compact configuration into a manual card.

## Use Wayne

- Open **Settings → Devices & services → Wayne Sourdough Tracker → Configure** to change **Daily feed time**, the pantry sensor, temperature targets, or Companion app phone. The feed time defaults to 6:00 pm in Home Assistant's timezone. Any feeding logged that calendar day skips the reminder. An unlogged day remains overdue until the next feed.
- Place a Home Assistant temperature sensor near the jar. The adjustable pantry target starts at 24–27 °C. Wayne shows a reading outside the target immediately and records a warning once it remains too warm or too cool for an hour. A brief excursion or a missing reading resets an unconfirmed warning. The 48-hour graph uses Home Assistant's Recorder and needs the Wayne temperature entity included in history.
- On the phone, sign in to the same Home Assistant server in the Companion app and allow notifications. Then choose the phone in Wayne's settings. To test the link manually, use the phone's `notify.mobile_app_…` action in **Developer tools → Actions** with a test message and set `url` (iOS) and `clickAction` (Android) to `/wayne-sourdough/monitor` in the notification data. The phone needs an available connection to Home Assistant when opening the link.
- Feeding and warning logs are kept in Home Assistant across restarts and updates. Removing the integration deletes its saved feeding and warning logs.

Wayne is an unofficial fan project. The mascot is an original illustration inspired by *Letterkenny*.

## Develop

Run the integration tests on Linux with Python 3.14 and the matching Home Assistant test package.

```text
python -m pip install pytest-homeassistant==2026.11.3
python -c "import homeassistant, pytest; raise SystemExit(pytest.main())"
node --check custom_components/wayne_sourdough/frontend/wayne-card.js
```
