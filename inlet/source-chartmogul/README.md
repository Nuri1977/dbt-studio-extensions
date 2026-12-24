# Inlet source: ChartMogul

A **ChartMogul** source for [Rosetta Inlet](../core): reads the customers (with their MRR and ARR), subscription activities (new business, expansion, contraction, churn, reactivation), plans and data sources of a ChartMogul account through the **ChartMogul API v1 (`https://api.chartmogul.com/v1`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from ChartMogul's API reference, in the shape it documents. This source has **not been run against a real ChartMogul account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-chartmogul-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → ChartMogul**, and fill in the form.

## Signing in

In ChartMogul, open **Profile → API keys** and make a key with **read** access. It is sent with HTTP basic sign-in, the key as the user name and an empty password. **Test source** reads the account (`GET /account`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | A ChartMogul API key with read access. |
| Start date | none | Read activities from this day (YYYY-MM-DD) on the first sync. Empty for every activity. The other streams are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `customers` | `GET /customers` | `uuid` | Full refresh |
| `activities` | `GET /activities` | `uuid` | Incremental on `date` |
| `plans` | `GET /plans` | `uuid` | Full refresh |
| `data_sources` | `GET /data_sources` | `uuid` | Full refresh |

- Customers, activities and plans are read 200 at a time, following `cursor` while `has_more` is true. Activities are asked from `start-date` (the start date or the saved `date`).
- Money (`mrr`, `arr`, `activity_mrr` ...) is in cents of the account's currency, as ChartMogul gives it. ChartMogul's dashed field names become snake_case columns (`customer-since` → `customer_since`).
- Left out for now: the metrics endpoints (MRR, churn and LTV over time), invoices, subscriptions and contacts.

## Tests

- `npm test`: the config has no problems, sign-in, `start-date`, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,274 rows over 4 streams, with one rate limit answer), new data, and an incremental sync (471 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from ChartMogul's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real ChartMogul account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
