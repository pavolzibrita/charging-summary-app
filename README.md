# Charging Summary

Charging Summary is a zero-cost, low-maintenance EV charging tracker that runs inside **Google Apps Script** and **Google Sheets**. It pulls public-network receipts and Tesla charging history into one spreadsheet, records odometer snapshots, and presents a web-style **Dashboard** as the first tab.

The idea is simple: keep the family's charging history in a Sheet you already know how to share, version the automation on GitHub, and avoid a paid backend. ChargeHub receipts are read with native Gmail access. Tesla sessions and vehicle range come from the official Fleet API. Everything else is formulas, charts, and a time-driven trigger.

This repository is public. It contains **no** personal data, tokens, VINs, or spreadsheet IDs. Each household deploys its own copy and stores secrets in Apps Script Script Properties.

## Dashboard Preview & Sheet Template

![Charging Summary App Dashboard Preview (sample data)](docs/dashboard-preview.svg)

The image above is a static snapshot of the live `Dashboard` tab, filled with **synthetic sample data only**. Open [`examples/dashboard-preview.html`](examples/dashboard-preview.html) in any browser to see a full-fidelity mockup of the same layout: KPI cards, all seven charts, month-over-month comparison, session averages, the monthly summary, and top stations. The HTML file is self-contained and works offline. If GitHub Pages is enabled for this repository, the same file can be served as a static page.

`setupSheet()` builds the entire Sheet template from a blank Google Sheet. You do not copy tabs, headers, formulas, or charts by hand. After setup, the workbook has five tabs:

| Tab | Role |
| --- | --- |
| `Dashboard` | First tab. Web-style summary with KPI cards, charts, tables, and Tesla connection status. |
| `Sessions` | One row per charging session: energy, cost, station name, and provider. |
| `Odometer` | Timestamped odometer, battery %, charge limit, rated range, and usable pack snapshots. |
| `Metrics` | Formula tables that feed the Dashboard cards, charts, and station totals. |
| `Logs` | Wake attempts, warnings, errors, Tesla reconnect events, and migration summaries. |

The Dashboard sections are:

- **KPI cards:** Total Spent, Total Energy, Distance Driven, Avg Cost / km, Avg Cost / kWh, Tesla Rated Range @ 80% (with @ 100% in the subtitle), Real-World Range @ 80% (with @ 100% and real-world kWh/100 km), Sessions & Locations, Billed Efficiency, Projected Month-end Spend, Battery Degradation, Usable Pack, and Parked Drain.
- **Charts:** Weekly Energy Usage, Cost per kWh Over Time, Cost per km Over Time, Estimated Range Over Time (real-world @ 80%, rated @ 80%, rated @ 100%), Monthly Spend & Energy, Monthly Distance Driven, and Battery Health Trend.
- **Tables:** This Month vs. Last Month, Session Averages & Fees, Monthly Summary (last 12 months), and Top 10 Stations by Energy & Cost (including Avg $/kWh).

## What it does

- Syncs ChargeHub charging-session receipts from Gmail.
- Syncs Tesla Supercharger / Tesla charging history from the Fleet API.
- Records odometer, battery %, charge limit, rated range, and an estimated usable pack size. A new Odometer row is written only when kilometres change (rounded to 0.1 km) or battery % moves by at least 1 point.
- Deduplicates sessions by `Session ID` so re-running sync is safe.
- Writes five tabs: `Dashboard`, `Sessions`, `Odometer`, `Metrics`, `Logs`.
- Checks Tesla vehicle state hourly and records an odometer snapshot when the car is already online and km or battery % changed. A sleeping car is woken only when the latest odometer row is stale.
- Shows all-time KPIs, monthly summaries, station totals, battery-health trends, and usage charts. Charts are **not** split by Tesla vs ChargeHub.
- Adds a **Charging Summary** menu in the spreadsheet.

See [docs/compare.md](docs/compare.md) for a comparison with TeslaMate, TeslaSync, and other open-source EV charging trackers.

## Architecture

```mermaid
flowchart LR
  Gmail[ChargeHub receipt emails] --> ChargeHub[ChargeHub provider]
  TeslaAPI[Tesla Fleet API] --> Tesla[Tesla provider]
  ChargeHub --> Registry[Provider registry]
  Tesla --> Registry
  Registry --> Sync[syncAll / syncOdometer / menu / trigger]
  Sync --> Sessions[Sessions tab]
  Sync --> Odometer[Odometer tab]
  Sync --> Logs[Logs tab]
  Sessions --> Metrics[Metrics formulas]
  Odometer --> Metrics
  Metrics --> Dashboard[Dashboard KPIs and charts]
```

Providers implement a small interface (`id`, `name`, `syncSessions(ctx)`, optional `syncOdometer(ctx)`). Adding FLO, Electrify Canada/America, Shell Recharge, Ivy, or another network is a new file plus a `registerProvider()` call. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Repository layout

```text
appsscript.json          Apps Script manifest and OAuth scopes
src/config.js            Script Property configuration
src/auth.js              Tesla token cache, locked refresh, and reconnect web app
src/providers/           ChargeHub, Tesla, and the provider registry
src/sheet.js             Tab setup, append-only writers, Metrics formulas
src/logs.js              Logs tab helpers, wake decisions, and retention
src/migrate.js           Idempotent date and Tesla tax migration
src/dashboard.js         Dashboard styling, KPI cards, charts
src/main.js              Menu, triggers, and sync entry points
tests/                   Node unit tests and synthetic fixtures
examples/dashboard-preview.html  Static Dashboard mockup with synthetic sample data
docs/dashboard-preview.svg       README snapshot of the sample Dashboard
docs/tesla-fleet-api.md  Tesla Fleet API onboarding
docs/compare.md          Comparison with other open-source EV trackers
```

## Installation and deployment

### 1. Create the Google Sheet and Apps Script project

1. Create a Google Sheet named something generic, such as `Charging Summary`.
2. In the Sheet, open **Extensions → Apps Script**.
3. Note the Script ID from **Project Settings**. You will put it in a local `.clasp.json`, not in Git.

Enable the Apps Script API for the Google account that owns the script:

1. Open [script.google.com/home/usersettings](https://script.google.com/home/usersettings).
2. Turn **Google Apps Script API** on.

### 2. Push the code with clasp

```bash
git clone https://github.com/YOUR_GITHUB_USERNAME/charging-summary-app.git
cd charging-summary-app
npm install
cp .clasp.json.example .clasp.json
```

Edit `.clasp.json` and replace `YOUR_APPS_SCRIPT_ID` with your Script ID. Then:

```bash
npx clasp login
npm run push
```

`npm run open` opens the Apps Script editor. `npm run logs` shows recent executions.

### 3. Optional GitHub Actions deploy

The workflow in `.github/workflows/deploy.yml` can run `clasp push` on `main` or by manual dispatch. It skips safely when secrets are missing.

Add these repository secrets only if you want auto-deploy:

| Secret | Contents |
| --- | --- |
| `CLASP_SCRIPT_ID` | Your Apps Script ID |
| `CLASP_RC_JSON` | The full contents of `~/.clasprc.json` after `clasp login` |

Do not commit those files.

### 4. Set Script Properties

In the Apps Script editor open **Project Settings → Script Properties**.

| Key | Required | Default / notes |
| --- | --- | --- |
| `SPREADSHEET_ID` | Only if the script is standalone | Leave empty for a container-bound script |
| `TIMEZONE` | No | IANA timezone for Session and Odometer `Date` columns. When unset, uses the spreadsheet timezone, then the script timezone, then `America/Toronto`. Evening sessions stay on the local calendar day. |
| `CURRENCY` | No | `CAD` |
| `CHARGEHUB_ENABLED` | No | `true` |
| `CHARGEHUB_GMAIL_QUERY` | No | `from:passport@chargehub.com subject:"Charging Session Receipt"` |
| `CHARGEHUB_PROCESSED_LABEL` | No | `ChargingSummary/Processed` |
| `TESLA_ENABLED` | No | `false` until Fleet API is configured |
| `TESLA_CLIENT_ID` | If Tesla is enabled | From the Tesla developer app |
| `TESLA_CLIENT_SECRET` | If Tesla is enabled | From the Tesla developer app. Required for the built-in reconnect flow |
| `TESLA_REFRESH_TOKEN` | After Tesla is connected | Written by the reconnect web app. Do not copy this value from another tool |
| `TESLA_REDIRECT_URI` | No | Deployed web app URL. Used when `ScriptApp.getService().getUrl()` is empty |
| `TESLA_REGION` | No | `auto`, `na`, or `eu` |
| `TESLA_VIN` | No | Leave empty to use the first vehicle |
| `TESLA_ALLOW_WAKE` | No | Legacy alias for `TESLA_WAKE_FOR_ODOMETER` |
| `TESLA_WAKE_FOR_ODOMETER` | No | `false`. Set `true` to wake on every odometer sync |
| `TESLA_WAKE_STALE_HOURS` | No | `72`. Wake a sleeping car only when the latest odometer row is at least this old. `0` disables stale wakes |
| `DEFAULT_USABLE_PACK_KWH` | No | Fallback pack size if telemetry has no counters yet |
| `TARGET_CHARGE_LIMIT_PCT` | No | `80` |

Tesla onboarding is documented in [docs/tesla-fleet-api.md](docs/tesla-fleet-api.md): generate the EC `prime256v1` key pair, host `.well-known/appspecific/com.tesla.3p.public-key.pem`, create the developer app, register the partner domain in NA and/or EU, deploy the reconnect web app, and authorize Tesla once.

### Connecting Tesla Fleet API

Charging Summary keeps Tesla authentication unattended after a one-time owner setup:

1. Push the code with `clasp push`. That updates the editor copy only. A versioned web app keeps serving the last deployed version until you update that same deployment.
2. First time: in the Apps Script editor choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me** and **Who has access** to **Only myself**. Copy the web app URL and the deployment ID.
3. Later code updates: keep the same URL by running `clasp deploy -i YOUR_DEPLOYMENT_ID` (or **Deploy → Manage deployments → Edit → New version**). Do not create a second web app deployment unless you also change the Tesla redirect URI.
4. In the Tesla developer portal app, add that exact web app URL as an **Allowed Redirect URI**. If the script cannot read the deployed URL automatically, store it in Script Property `TESLA_REDIRECT_URI`.
5. After the first push of this version, open the Apps Script editor and run any function once so Google can ask for the new **send mail** and **user email** scopes.
6. Open the spreadsheet and choose **Charging Summary → Reconnect Tesla**, or open the web app URL. Click **Connect Tesla**, sign in, and approve the requested scopes.
7. The callback stores the refresh token and a cached access token in Script Properties. With `TESLA_REGION=auto`, it then calls `GET /api/1/users/region` and refreshes with the account home-region audience when needed. Later runs reuse the access token until five minutes before expiry and refresh only when needed.

Each consumer must complete its own Tesla authorization. Never copy a refresh token between Charging Summary, TeslaMate, a script, or any other tool: Tesla refresh tokens rotate, and using one copy invalidates the other.

If Tesla later rejects the grant, the Dashboard shows a **Reconnect Tesla** link, the script emails the owner at most once per 24 hours, and hourly sync skips Tesla until you reconnect. Do not paste tokens into source files, issues, or screenshots.

### 5. Authorize and set up the sheet

1. In the Apps Script editor, run `setupSheet()`.
2. Approve Gmail, Sheets, external request, send mail, user email, and trigger permissions.
3. Confirm the Sheet now has `Dashboard`, `Sessions`, `Odometer`, `Metrics`, and `Logs`.
4. Run `syncAll()` once.
5. Run `installTriggers()` to sync sessions every six hours and odometer every hour.

The first run can take a minute if Gmail has a long receipt history.

### Upgrading

After `clasp push`, update the existing web app deployment with `clasp deploy -i YOUR_DEPLOYMENT_ID` so the reconnect URL stays the same. Then re-authorize the script in the editor if Google prompts for send-mail or user-email access. If this spreadsheet already has synced rows, run **Charging Summary → Set up sheet** once after deploying this version so Metrics formulas and the Dashboard pick up the current calculations. Setup rewrites parseable Odometer timestamps as ISO UTC, sorts those rows by the parsed instant, and refreshes first/latest Metrics such as Latest Battery %, usable pack, rated range, battery degradation, and Parked Drain. Mixed older Sheets date-time values and newer ISO timestamps are both accepted, as are battery readings stored as `0..1` percentages or `0..100` values. Then run **Charging Summary → Fix dates and Tesla tax** (`migrateDataFixes()` in the Apps Script editor does the same). The migration recomputes `Date` from each stored timestamp in the configured timezone, re-fetches Tesla charging history to split pre-tax `Charging Cost` from `Tax`, leaves the manual baseline odometer row unchanged, and writes WARN lines plus one INFO summary row to the `Logs` tab. It does not append or delete rows, and it is safe to run more than once.

To collapse older same-km / same-battery odometer rows, run **Charging Summary → Remove duplicate odometer rows** (`dedupeOdometerRows()` in the Apps Script editor). That cleanup keeps the earliest row of each unchanged run, never deletes a manual baseline row, and writes one INFO `odometer_dedupe` summary to `Logs`. It is safe to run more than once.

## How to use and share

1. Open the Sheet. The first tab is **Dashboard**.
2. Use **Charging Summary → Sync all** after a road trip if you do not want to wait for the trigger. **Sync Odometer Now** records a snapshot without pulling receipts. **Reconnect Tesla** shows the owner-only Tesla authorization link. After upgrading an existing sheet, run **Set up sheet**, then **Fix dates and Tesla tax**, then **Remove duplicate odometer rows** if the Odometer tab still has repeated readings.
3. Share the Sheet with family members who should see costs and range. Give edit access only to people who should run the menu.
4. Add a baseline odometer so distance and cost-per-km are meaningful:
   - Open the **Odometer** tab.
   - Insert a row with the delivery date and the delivery odometer in **kilometres**.
   - Leave the other telemetry columns empty if you do not have them.
5. Change the target charge limit in `Dashboard!D3` if the household usually charges to a value other than 80%.

The Dashboard cards show:

- Total spent
- Total energy
- Distance driven
- Average cost per km (charging spend on or after the first odometer baseline date)
- Average cost per kWh
- Tesla rated range at the target charge limit, with 100% rated range in the subtitle
- Real-world range at the target charge limit, with 100% real-world range and battery-adjusted kWh/100 km in the subtitle
- Total sessions and locations
- Billed efficiency in kWh/100 km
- Projected month-end spend
- Battery degradation versus the earliest usable-pack or 100% range reading
- Latest usable pack size
- Parked drain in battery % per day, with rated-range km lost per day and sampled parked hours in the subtitle

The Dashboard also includes a **This Month vs. Last Month** comparison, session averages and fee totals, a monthly summary table, and the top 10 stations by spend. Stations are grouped by location name only.

Real-world range uses billed charging energy plus the net battery state-of-charge change since the first odometer snapshot, so Sentry Mode, cabin heating, accessory drain, and charging losses are included. First and latest battery %, usable pack, and Tesla rated range follow the chronologically earliest and latest Odometer timestamps, including several readings on the same calendar day. Tesla rated range still comes from the latest implied 100% EPA-style reading. Parked Drain looks at consecutive Odometer rows where kilometres did not change and battery % fell, ignores charging pairs where battery rose, and stays blank until at least one such parked pair exists. Dropping exact-repeat odometer rows does not change distance driven; real-world range still uses the earliest and latest kept battery readings.

The charts are weekly energy, cost per kWh over time, cost per km over time, estimated range over time (real-world and Tesla rated), monthly spend and energy for the last 12 months, monthly distance driven for the last 12 months, and battery health (rolling usable pack and implied 100% range).

## ChargeHub notes

ChargeHub sync uses `GmailApp.search()`, which runs as the Google account that authorized the script. That avoids the short refresh-token lifetime that personal Gmail OAuth clients often hit.

Processed threads receive the `ChargingSummary/Processed` label. Sessions are still deduplicated by receipt / session id, so removing the label and syncing again will not duplicate rows.

The parser accepts plain-text receipts and falls back to HTML. Free `$0` sessions are kept.

## Tesla notes

- Access tokens are cached in Script Properties and reused until five minutes before expiry. Refresh runs under a script lock, re-reads properties inside the lock, and writes any rotated `refresh_token` before the new access token is used.
- Transient token errors (network, HTTP 429, HTTP 5xx) are retried with a short backoff. A 400/401 `invalid_grant` or `login_required` response sets `TESLA_AUTH_STATUS=needs_reconnect` and stops Tesla calls until the owner reconnects.
- `TESLA_REGION=na` or `eu` pins the Fleet API audience. `TESLA_REGION=auto` resolves the account home region with `GET /api/1/users/region` after reconnect, stores `TESLA_FLEET_API_BASE`, and still queries both NA and EU Fleet API hosts for sessions.
- History parsing extracts pre-tax charging cost from `netDue`, tax as `totalDue - netDue`, total cost, kWh, duration, site name, session id, and invoice number. `Date` uses the configured timezone, so a 11:30 PM local session stays on that calendar day.
- Odometer miles are converted to kilometres.
- Hourly `syncOdometer`, **Sync all**, and **Sync Tesla** call `GET /api/1/vehicles` first. If the car is online, they read `vehicle_data` and append a snapshot only when odometer kilometres differ from the latest stored row (rounded to 0.1 km) or battery % moved by at least 1 percentage point. Exact repeats are skipped even after many hours. The first row on an empty tab is always written.
- If the car is asleep, it is woken only when `TESLA_WAKE_FOR_ODOMETER=true`, or when `TESLA_WAKE_STALE_HOURS` is greater than 0 and the latest odometer row is missing or at least that many hours old. A 6-hour cooldown prevents a failed wake from retrying every hour.
- Every `wake_up` attempt is recorded on the `Logs` tab. `Logs` also keeps `WARN` and `ERROR` rows from sync, token refresh, and parse failures, plus the INFO summaries from `migrateDataFixes()`, `dedupeOdometerRows()`, and a successful Tesla reconnect (`tesla_connected`). Other INFO lines, including routine Tesla token refresh, go to the Apps Script Logger only. Entries older than 60 days are dropped. Tokens, VINs, and emails are redacted.

## Extending with a new charging network

1. Add `src/providers/<network>.js`.
2. Parse the network's email or API into the session shape described in [CONTRIBUTING.md](CONTRIBUTING.md).
3. Call `registerProvider()`.
4. Add Script Properties if the provider needs an enable flag or query.
5. Add synthetic fixtures and run `npm test`.

The registry is the only integration point. Sheet writing, deduplication, and the Dashboard stay unchanged.

## AI prompt recipes

Paste these into an AI coding assistant together with this repository. Ask it to keep placeholders and synthetic fixtures only.

### Add a new receipt parser

```text
Add a new charging-network provider to this Google Apps Script project.
Network name: Example Network
Receipt sender: receipts@example-network.test
The email contains session id, start time, duration, kWh, station name, address,
activation fee, charging cost, idle fee, tax, and total.
Follow src/providers/chargehub.js and the provider interface in src/providers/registry.js.
Keep parsing in a pure function that Node tests can call.
Add synthetic fixtures under tests/fixtures and a tests/example-network.test.js file.
Do not include real emails, names, addresses, or tokens.
Run npm test.
```

### Add an API-based provider

```text
Add a provider that fetches charging sessions from Example Network's HTTPS API.
Read the API key from Script Properties as EXAMPLE_NETWORK_API_KEY.
Register the provider in src/providers/example-network.js.
Map API fields onto the existing Sessions columns and dedupe by sessionId.
Document the new Script Properties in README.md.
Use placeholder URLs and synthetic JSON fixtures only.
```

### Tweak Dashboard charts

```text
Update src/dashboard.js and src/sheet.js so the Dashboard keeps the same KPI cards
but changes the cost-per-kWh chart to show weekly average cost per kWh instead of per-session cost per kWh.
Keep charts focused on overall usage. Do not split Tesla vs ChargeHub.
Preserve the dark-slate header and non-overlapping chart layout.
Keep every Metrics spill table in its own columns so ARRAYFORMULA ranges cannot collide.
```

### Add a weekly summary email

```text
Add a sendWeeklySummary() function that emails a short plain-text digest to the
address stored in Script Property SUMMARY_EMAIL_TO.
Include total spent this week, energy, session count, and current estimated range.
Install it from installTriggers() as a Monday morning trigger.
Do not hard-code any email address. Default SUMMARY_EMAIL_TO to empty and skip sending
when it is unset.
```

### Add a monthly CSV export

```text
Add exportMonthlyCsv() that writes last month's Sessions rows to a CSV file in Drive
and logs the file URL. Keep the function idempotent and free of personal data in source.
```

## Local tests

```bash
npm install
npm test
```

Tests cover ChargeHub receipt parsing (taxed, free, HTML, markdown Transaction ID receipts, fallback ids), Tesla history and vehicle-data parsing (including `netDue` tax splits), Tesla token cache reuse, locked refresh, transient retry, reconnect alerts, OAuth state checks, local-timezone dates, date/tax migration planners, region merge, deduplication, stale-wake decisions, odometer append and cleanup rules, chronological first/latest odometer snapshots, parked-drain math, Logs retention and sheet filtering, Sheets Date / `yyyy-MM-dd HH:mm` timestamps, metric math, baseline cost-per-km, battery-adjusted real-world range, monthly summaries, config validation, Metrics layout isolation, and the provider registry.

CI runs the same `npm test` command on every push and pull request.

## Privacy

- `.clasp.json`, `.clasprc.json`, `.env*`, `node_modules/`, and `*.pem` private keys are gitignored.
- Ship copy: `.clasp.json.example`.
- If you fork this project, scan your diff for tokens and personal identifiers before pushing.

## License

[MIT](LICENSE)
