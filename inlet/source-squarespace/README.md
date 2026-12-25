# Inlet source: Squarespace

A **Squarespace** source for [Rosetta Inlet](../core): reads the orders, transactions, products, inventory and customer profiles of a Squarespace site through the **Squarespace Commerce and Profiles APIs** (`api.squarespace.com`). The site needs a Commerce plan for the API.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Squarespace's API documentation, in the shape it documents. This source has **not been run against a real Squarespace account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-squarespace-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Squarespace**, and fill in the form.

## Signing in

**API key**: in Squarespace, **Settings → Advanced → Developer API Keys → Generate key**, with read access to Orders, Transactions, Products, Inventory and Profiles. It is sent as a Bearer token, with the User-Agent header Squarespace asks for.

**Test source** reads the site the key belongs to (`GET /1.0/authorization/website`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. Squarespace → Settings → Advanced → Developer API Keys → Generate key, with read access to Orders, Transactions, Products, Inventory and Profiles. |
| Start date | required | Read orders and transactions changed on or after this day (YYYY-MM-DD). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `id` | `modified_on` | Totals as numbers in the order currency; line items as JSON |
| `transactions` | `id` | `modified_on` | Payments as JSON |
| `products` | `id` |  |  |
| `inventory` | `variant_id` |  | Keyed by variant |
| `profiles` | `id` |  | Customers, subscribers and contacts |

Squarespace serves 50 records to a page. Orders and transactions are asked for as changed between the start date, or an hour before the newest change already read, and now.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
