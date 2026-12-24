# Inlet source: Better Stack

A **Better Stack** source for [Rosetta Inlet](../core): reads the monitors, heartbeats, incidents, monitor groups and status pages of a Better Stack Uptime team through the **Better Stack Uptime API** (`https://uptime.betterstack.com/api`, v2 and v3).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Better Stack's API documentation, in the shape it documents. This source has **not been run against a real Better Stack account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-better-stack-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Better Stack**, and fill in the form.

## Signing in

1. **Uptime API token**: **Settings → API tokens**, a team-based Uptime token. It is sent as a Bearer token and reads that team.

**Test source** reads the first monitor (`GET /api/v2/monitors`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Uptime API token | required | Kept in Studio's keystore. A team's Uptime API token: Settings → API tokens → Team-based tokens (or a global token for a single team). |
| Incidents from | `2024-01-01` | The first sync reads incidents started on or after this day. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `monitors` | `id` |  | `name` is the monitor's pronounceable name |
| `heartbeats` | `id` |  |  |
| `incidents` | `id` | `started_at` | From the v3 incidents list |
| `monitor_groups` | `id` |  |  |
| `status_pages` | `id` |  |  |

Lists are read 50 to a page, following `pagination.next`. Incidents are asked for from the day before the newest one already read, so each incremental sync reads that day again (incidents are often acknowledged or resolved after they start).

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
