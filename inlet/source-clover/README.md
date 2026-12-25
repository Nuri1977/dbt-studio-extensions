# Inlet source: Clover

A **Clover** source for [Rosetta Inlet](../core): reads the orders, payments, refunds, customers, items, categories and employees of one Clover merchant through the **Clover REST API** (`api.clover.com/v3`, or the European, Latin American or sandbox address).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Clover's API documentation, in the shape it documents. This source has **not been run against a real Clover account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-clover-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Clover**, and fill in the form.

## Signing in

1. **Region**: where the merchant account lives (North America, Europe, Latin America, or the developer sandbox).
2. **Merchant ID**: the 13 letters and digits in the Clover dashboard address (`…/merchants/<ID>/…`).
3. **API token**: in the Clover dashboard, **Account & Setup → API Tokens → Create new token**, with read access to Orders, Payments, Customers, Inventory and Employees. An app's OAuth access token works too. It is sent as a Bearer token.

**Test source** reads the merchant (`GET /v3/merchants/<ID>`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Region | `north_america` | Where the merchant account lives. |
| Merchant ID | required | The 13-character merchant ID, shown in the Clover dashboard under Account & Setup → Merchants, and in its address. |
| API token | required | Kept in Studio's keystore. Clover dashboard → Account & Setup → API Tokens → Create new token, with read access to Orders, Payments, Customers, Inventory and Employees. An app's OAuth access token works too. |
| Start date | required | Read orders, payments and customers changed on or after this day (YYYY-MM-DD). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `id` | `modified_at` | Totals in cents; line items as JSON |
| `payments` | `id` | `modified_at` | Amounts, tips and tax in cents |
| `refunds` | `id` |  |  |
| `customers` | `id` | `modified_at` | With the first email address |
| `items` | `id` |  | The inventory items, with their category ids |
| `categories` | `id` |  |  |
| `employees` | `id` |  |  |

Lists are read 100 to a page. Orders, payments and customers are asked for with `filter=modifiedTime>=…` from the start date, or from an hour before the newest change already read. Money stays in cents, as Clover sends it.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
