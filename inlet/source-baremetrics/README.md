# Inlet source: Baremetrics

Reads the data sources of a [Baremetrics](https://baremetrics.com) account and the customers, subscriptions and plans of each into a warehouse, through Baremetrics' REST API (`https://api.baremetrics.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Baremetrics's API documentation, in the shape it documents. This source has **not been run against a real Baremetrics account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-baremetrics-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Baremetrics**, and fill in the form.

## Signing in

1. **API key**: in Baremetrics, **Settings → API**, copy the live key. It is sent as a Bearer token.

**Test source** lists the data sources (`GET /v1/sources`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Baremetrics, Settings → API, copy the live API key. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `sources` | `id` |  | One row a connected billing provider |
| `customers` | `source_id`, `oid` |  | Every source's customers; lifetime value in cents |
| `subscriptions` | `source_id`, `oid` |  | Customer and plan as their IDs; discounts and add-ons as JSON |
| `plans` | `source_id`, `oid` |  | Prices per currency as JSON |

Records are keyed by the data source and Baremetrics' `oid`. The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
