# Inlet source: Smartlook

Reads the event definitions, funnels and sessions (their details, not the replays) of a [Smartlook](https://www.smartlook.com) project into a warehouse, through Smartlook's REST API (`https://api.eu.smartlook.cloud` or `https://api.us.smartlook.cloud`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Smartlook's API documentation, in the shape it documents. This source has **not been run against a real Smartlook account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-smartlook-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Smartlook**, and fill in the form.

## Signing in

1. **API token**: in Smartlook, **Project settings → REST API → New token**. Only the project owner can make one, and a token unused for 90 days stops working. It is sent as a bearer token.
2. **Region**: EU unless your project says otherwise.

**Test source** lists one event (`GET /api/v1/events`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A REST API token of the project: in Smartlook, Project settings → REST API → New token (the project owner can make one). A token unused for 90 days stops working. |
| Region | `eu` | Where the project is kept: eu (api.eu.smartlook.cloud) or us (api.us.smartlook.cloud). Organization → Project settings shows it. |
| Start date | none | The first day to read sessions from (YYYY-MM-DD). Empty for the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `events` | `id` |  | Event definitions; their rule as JSON |
| `funnels` | `id` |  | Their steps as JSON |
| `sessions` | `id` | `started_at` | Found with the session search, oldest first from an hour before the last one read; custom properties as JSON |

Smartlook allows few API calls an hour (20 on the free plan, 100 on paid plans, 1,000 with the REST API add-on), so keep syncs far apart; answers 429 are waited out and retried. Events and funnels are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
