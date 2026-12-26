# Inlet source: StatusCake

Reads the uptime checks with their history and alerts, the SSL, page speed and heartbeat checks, and the contact groups of a [StatusCake](https://www.statuscake.com) monitoring account into a warehouse, through StatusCake's REST API (`https://api.statuscake.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from StatusCake's API documentation, in the shape it documents. This source has **not been run against a real StatusCake account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-statuscake-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → StatusCake**, and fill in the form.

## Signing in

1. **API token**: in StatusCake, **My Account → API Keys**. It reads the whole account.

**Test source** counts your uptime checks. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. In StatusCake, My Account → API Keys: an API token. It reads the whole account. |
| Start date | none | Read uptime history and alerts on or after this day (YYYY-MM-DD). Empty for the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `uptime_checks` | `id` |  | Uptime checks, with their current status |
| `uptime_history` | `test_id`, `created_at`, `location` | `created_at` | Each run of each uptime check: status code, location and response time in ms |
| `uptime_alerts` | `id` | `triggered_at` | Up and down alerts of each uptime check |
| `ssl_checks` | `id` |  | SSL certificate checks |
| `pagespeed_checks` | `id` |  | Page speed checks, with their latest stats as JSON |
| `heartbeat_checks` | `id` |  | Heartbeat checks |
| `contact_groups` | `id` |  | Contact groups |

Uptime history and alerts are read check by check with StatusCake's `after` filter, from an hour before the last one read, newest first, following `links.next`; the other streams are read whole, 100 rows a page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
