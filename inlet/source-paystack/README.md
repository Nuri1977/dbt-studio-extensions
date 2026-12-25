# Inlet source: Paystack

A **Paystack** source for [Rosetta Inlet](../core): reads the transactions, customers, refunds, settlements, subscriptions, plans, transfers and disputes of a Paystack business through the **Paystack API** (`https://api.paystack.co`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Paystack's API documentation, in the shape it documents. This source has **not been run against a real Paystack account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-paystack-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Paystack**, and fill in the form.

## Signing in

1. **Secret key**: in the Paystack dashboard, **Settings → API Keys & Webhooks**: the live key (`sk_live_…`) or the test key (`sk_test_…`). It is sent as a Bearer token; a public key (`pk_…`) is refused before any request.

**Test source** reads the balance (`GET /balance`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Secret key | required | Kept in Studio's keystore. Your live (sk_live_) or test (sk_test_) secret key: Settings → API Keys & Webhooks in the Paystack dashboard. |
| Start date | none | Read transactions and customers made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `transactions` | `id` | `created_at` | Amounts in the subunit (kobo, pesewas, cents); customer and card as columns |
| `customers` | `id` | `created_at` |  |
| `refunds` | `id` |  | The refunded transaction's id |
| `settlements` | `id` |  |  |
| `subscriptions` | `id` |  | Customer and plan codes as columns |
| `plans` | `id` |  |  |
| `transfers` | `id` |  |  |
| `disputes` | `id` |  |  |

Lists are read 100 to a page. Amounts are whole numbers in the currency's subunit, as Paystack gives them. An incremental sync reads transactions and customers made since a day before the newest one it has read; a transaction's later status change comes with a full refresh.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
