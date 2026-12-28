# Comparison with other EV charging trackers

Charging Summary is a Google Apps Script + Sheets tracker. This page compares it with other open-source projects that log EV charging, cost, or battery data. Star counts and feature notes are approximate and change over time.

| Project | Stack | Data source | Setup | Cost | License | Best for |
| --- | --- | --- | --- | --- | --- | --- |
| [TeslaMate](https://github.com/teslamate-org/teslamate) | Self-hosted Elixir, Postgres, Grafana, optional MQTT (Docker) | Tesla Fleet API vehicle polling | High | Free software (needs an always-on server) | AGPL-3.0 (~9,460 stars) | Deep drive telemetry and battery health |
| [TeslaSync](https://github.com/ev-dev-labs/teslasync) | Self-hosted Go, React, PostgreSQL/TimescaleDB via Docker or Helm | Fleet API, Fleet Telemetry, Tesla charging history | High (no built-in browser login) | Hosting and API use may cost money | MIT (evolving) | Homelab users wanting many dashboards, alerts, and remote commands |
| [santhom24/ev-charging-tracker](https://github.com/santhom24/ev-charging-tracker) | Python Streamlit app on a Google Cloud e2-micro VM over Tailscale | Fleet API polled every 15 min + Supercharger bills + Danish hourly prices | Medium (~10–15 min) | $0 on the free tier (Tesla developer account needs a payment method) | MIT (Denmark-only for home prices) | Danish owners tracking real home-charging cost |
| [themonomers/tesla](https://github.com/themonomers/tesla) | Python/Go scripts on cron on your own machine, writing to Google Sheets | Daily Fleet API vehicle data | Medium–high | Free (needs an always-on machine) | No license (~27 stars) | Daily Sheets logs plus charge/climate automation |
| [spydernet3/Mileage-and-Battery-Life-cycle-tracker](https://github.com/spydernet3/Mileage-and-Battery-Life-cycle-tracker) | Apps Script web app + Sheets | Manual entry only | Low | Free | No license | Manual mileage and charge-cycle logs |
| **charging-summary-app** (this repo) | Apps Script on a 6-hour trigger, stored in GitHub, deployed with `clasp`, Sheet dashboard | ChargeHub receipt emails + Tesla Fleet API charging history and odometer snapshots (extensible provider registry) | Low–medium | $0, no server | MIT | Automatic, shareable family charging summaries with no server |

## What each project shows

### TeslaMate

Charge counts, energy, total cost, cost per 100 km and per kWh, top stations, battery capacity and degradation, consumption, and per-period statistics. TeslaMate also records high-resolution drive telemetry that a spreadsheet tracker does not attempt.

### TeslaSync

Total cost, average $/kWh, cost/km, gas savings, average session cost/energy/duration, free sessions, monthly breakdown, cost forecast, and battery health. The wider app also covers live dashboards, alerts, and remote commands.

### santhom24/ev-charging-tracker

Summaries by location with a period filter, km driven, kWh/100 km, cost per 100 km, petrol comparison, month forecast, and cost per day/month. Home-price features are built around Danish hourly electricity prices.

### themonomers/tesla

Daily odometer, range, estimated battery capacity, charge limit, temperatures, tire pressure, and mileage/efficiency graphs written into Google Sheets.

### spydernet3/Mileage-and-Battery-Life-cycle-tracker

Last mileage, cycles completed, and days used since last charge, entered by hand.

### charging-summary-app

All-time and monthly charging summaries from ChargeHub receipts and Tesla charging history: spend, energy, distance, cost per km, cost per kWh, efficiency (kWh/100 km), projected month-end spend, session averages, top stations, battery-health trend, and odometer/range charts. Charts stay combined across providers so a family dashboard is not split into Tesla vs ChargeHub views.

## How to choose

- Choose **TeslaMate** or **TeslaSync** when you can run an always-on server and want deep vehicle telemetry.
- Choose **santhom24/ev-charging-tracker** when home charging cost depends on Danish hourly prices.
- Choose **themonomers/tesla** when you already run cron jobs and want daily Sheet logs plus climate/charge automation.
- Choose **spydernet3/Mileage-and-Battery-Life-cycle-tracker** when manual mileage and cycle logging is enough.
- Choose **charging-summary-app** when you want automatic, shareable charging summaries in Google Sheets with no server to host.
