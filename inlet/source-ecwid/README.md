# Inlet source: Ecwid

Reads the orders, products, customers, categories and discount coupons of an [Ecwid](https://www.ecwid.com) store into a warehouse, through Ecwid's REST API (`https://app.ecwid.com/api/v3/{storeId}`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Ecwid's API documentation, in the shape it documents. This source has **not been run against a real Ecwid account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-ecwid-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Ecwid**, and fill in the form.

## Signing in

1. **Store ID**: at the bottom of the Ecwid control panel, or on your custom app's Details page.
2. **Secret token**: make a custom app in **Apps → My apps** with read access to orders, catalog and customers, and copy its secret token (`secret_…`). It is sent as a bearer token.

**Test source** reads your store profile (`GET /profile`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Store ID | required | Your store ID: in Ecwid, at the bottom of the control panel, or in Apps → My apps → your custom app → Details. |
| Secret token | required | Kept in Studio's keystore. The secret token (secret_…) of a custom app with read access, from its Details page in the Ecwid control panel. It is sent as a bearer token. |
| Start date | none | Read orders and products changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `id` | `update_timestamp` | Line items and shipping person as JSON |
| `products` | `id` | `update_timestamp` |  |
| `customers` | `id` |  |  |
| `categories` | `id` |  |  |
| `discount_coupons` | `id` |  |  |

Orders and products are read incrementally with Ecwid's `updatedFrom` filter (in seconds), reading an hour again before the last change saved; customers, categories and coupons are read whole. Pages are 100 records.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
