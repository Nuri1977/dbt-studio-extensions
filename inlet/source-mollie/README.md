# Inlet source: Mollie

A **Mollie** source for [Rosetta Inlet](../core): reads the payments, refunds, chargebacks, customers and subscriptions of a Mollie website profile through the **Mollie API v2** (`https://api.mollie.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Mollie's API documentation, in the shape it documents. This source has **not been run against a real Mollie account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mollie-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Mollie**, and fill in the form.

## Signing in

In Mollie, open **Developers → API keys** and copy the **live** key (`live_…`) or the **test** key (`test_…`) of the website profile. It is sent as a Bearer token; a test key reads test mode. **Test source** reads one payment (`GET /payments`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A live_ or test_ API key of a website profile: Developers → API keys. Sent as a Bearer token. A test_ key reads test mode. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `payments` | `id` |  | Amounts in the currency's main unit (10.00) |
| `refunds` | `id` |  |  |
| `chargebacks` | `id` |  |  |
| `customers` | `id` |  |  |
| `subscriptions` | `id` |  | Every customer's subscriptions |

Every stream is a full refresh, read 250 at a time by following `_links.next`: Mollie's lists have no filter on when an item changed, and a payment's status keeps changing after it is made. Left out for now: settlements, balances and invoices (they need an organization access token), orders and payment links.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
