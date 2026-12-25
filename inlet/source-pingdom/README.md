# Inlet source: Pingdom

Reads the uptime checks, alerts sent, alerting contacts, maintenance windows and probe servers of a [Pingdom](https://www.pingdom.com) account into a warehouse, through Pingdom's REST API (`https://api.pingdom.com/api/3.1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Pingdom's API documentation, in the shape it documents. This source has **not been run against a real Pingdom account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-pingdom-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Pingdom**, and fill in the form.

## Signing in

1. **API token**: in Pingdom, **Integrations → The Pingdom API → Add API token**. A read-only token is enough. It is sent as a bearer token.

**Test source** lists one check (`GET /checks`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A read-only API token: in Pingdom, Integrations → The Pingdom API → Add API token. It is sent as a bearer token. |
| Start date | none | Read alerts sent on or after this day (YYYY-MM-DD). Empty for the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `checks` | `id` |  | Uptime checks with their tags as JSON |
| `alerts` | `checkid`, `contactid`, `time`, `via` | `time` | Alerts sent, from `/actions`; keyed by check, contact, time and channel |
| `contacts` | `id` |  | Notification targets as JSON |
| `maintenance` | `id` |  | The checks each window covers as JSON |
| `probes` | `id` |  | Pingdom's probe servers |

Alerts are read incrementally by the time they were sent (Pingdom's `from` filter, in seconds), 300 a page; the other streams are read whole. Check results per probe and transaction checks are not read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
