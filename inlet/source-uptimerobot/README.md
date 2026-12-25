# Inlet source: UptimeRobot

An **UptimeRobot** source for [Rosetta Inlet](../core): reads the monitors, monitor logs (each up, down and paused event), alert contacts, maintenance windows and status pages of an UptimeRobot account through the **UptimeRobot API v2** (`https://api.uptimerobot.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from UptimeRobot's API documentation, in the shape it documents. This source has **not been run against a real UptimeRobot account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-uptimerobot-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → UptimeRobot**, and fill in the form.

## Signing in

1. **API key**: the main API key or the read-only API key from **Integrations & API → API**. It is sent in each request's form (`api_key`); a monitor-specific key reads only its monitor.

**Test source** reads the account details (`getAccountDetails`); UptimeRobot answers a refused key with `stat: fail`, which Test source reports. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. The account's main API key or read-only API key: Integrations & API → API. |
| Logs from | `2026-01-01` | The first sync reads monitor logs from this day (UptimeRobot keeps them for a limited time, by plan). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `monitors` | `id` |  |  |
| `monitor_logs` | `id` | `datetime` | Event type 1 is down, 2 up, 98 started, 99 paused |
| `alert_contacts` | `id` |  | Names and kinds only; the email or number of each contact is left out |
| `maintenance_windows` | `id` |  |  |
| `status_pages` | `id` |  |  |

Lists are read 50 to a page. Logs are read with the monitors (`logs=1`) from a day before the newest event already read, so each incremental sync reads that day again.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
