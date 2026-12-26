# Inlet source: Printful

Reads the orders and synced products of a [Printful](https://www.printful.com) store into a warehouse, through Printful's REST API (`https://api.printful.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Printful's API documentation, in the shape it documents. This source has **not been run against a real Printful account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-printful-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Printful**, and fill in the form.

## Signing in

1. **Private token**: in the Printful Developer Portal, **Your tokens → Create token**, with read access to orders and sync products. It is sent as a bearer token.
2. **Store ID**: only for an account-level token, the store to read (sent in the `X-PF-Store-Id` header).

**Test source** reads the store (`GET /store`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Private token | required | Kept in Studio's keystore. A Printful private token: in the Printful Developer Portal, Your tokens → Create token, with read access to orders and sync products. |
| Store ID | none | Only for an account-level token: the store to read. Empty for a store-level token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `id` |  | Recipient and totals taken out of the order; items and shipments as JSON |
| `products` | `id` |  | Synced products with their variant counts |

The API has no filter for what changed, so both streams are read whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
