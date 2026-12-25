# Inlet source: GoCardless

A **GoCardless** source for [Rosetta Inlet](../core): reads the customers, mandates, payments, payouts and subscriptions of a GoCardless account through the **GoCardless API** (`https://api.gocardless.com`, or `https://api-sandbox.gocardless.com` for a sandbox account).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from GoCardless's API documentation, in the shape it documents. This source has **not been run against a real GoCardless account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gocardless-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → GoCardless**, and fill in the form.

## Signing in

In GoCardless, open **Developers → Create → Access token**, give it **read-only** access, and copy it. It is sent as a Bearer token, with the `GoCardless-Version: 2015-07-06` header. Pick **sandbox** for a sandbox account's token. **Test source** reads the creditor (`GET /creditors`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. A read-only access token: Developers → Create → Access token. Sent as a Bearer token. |
| Environment | `live` | live for real payments; sandbox for a sandbox account's token. |
| Start date | none | Read payments created on or after this day (YYYY-MM-DD) on the first sync. Empty for all of them. The other streams are always read whole. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `customers` | `id` |  |  |
| `mandates` | `id` |  |  |
| `payments` | `id` | `created_at` | Amounts in the smallest unit, from `created_at[gte]` |
| `payouts` | `id` |  |  |
| `subscriptions` | `id` |  |  |

Lists are read 500 at a time, after the last id read. Payments are asked for from the start date, or the newest `created_at` already read; a payment's later status changes (paid out, failed) are picked up on a full refresh. Left out for now: events, refunds, instalment schedules and payout items.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
