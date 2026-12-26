# Inlet source: Flutterwave

Reads the transactions, transfers and subaccounts of a [Flutterwave](https://flutterwave.com) account into a warehouse, through Flutterwave's REST API (`https://api.flutterwave.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Flutterwave's API documentation, in the shape it documents. This source has **not been run against a real Flutterwave account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-flutterwave-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Flutterwave**, and fill in the form.

## Signing in

1. **Secret key**: in the Flutterwave dashboard, **Settings → API Keys**, copy the secret key. It is sent as a bearer token. A test-mode key reads test data.

**Test source** reads your balances (`GET /v3/balances`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Secret key | required | Kept in Studio's keystore. Your Flutterwave secret key: in the dashboard, Settings → API Keys (it starts with FLWSECK). A test-mode key reads test data. |
| Start date | none | Read transactions made on or after this day (YYYY-MM-DD). Empty for the last year. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `transactions` | `id` | `created_at` | Payments taken; customer taken out, card and meta as JSON |
| `transfers` | `id` |  | Payouts to bank accounts |
| `subaccounts` | `id` |  | Split payment partners |

Transactions are read from the start date (the last year when empty), then only those made since the last one read. The API filters by day and gives 10 records a page. Transfers and subaccounts are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
