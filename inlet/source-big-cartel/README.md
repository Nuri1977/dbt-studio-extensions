# Inlet source: Big Cartel

Reads the orders, products and categories of a [Big Cartel](https://www.bigcartel.com) store into a warehouse, through Big Cartel's API (`https://api.bigcartel.com/v1`, JSON:API).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Big Cartel's API documentation, in the shape it documents. This source has **not been run against a real Big Cartel account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-big-cartel-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Big Cartel**, and fill in the form.

## Signing in

1. **Account ID**: your store's account number.
2. **Access token**: an OAuth access token for your store from a Big Cartel API app (developers.bigcartel.com). It is sent as a Bearer token, with the `application/vnd.api+json` Accept header and a User-Agent, as Big Cartel asks.

**Test source** reads the account (`GET /v1/accounts/<id>`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | Your Big Cartel account ID (the number GET /v1/accounts answers for your token). |
| Access token | required | Kept in Studio's keystore. An OAuth access token for your store from a Big Cartel API app (developers.bigcartel.com). |
| Start date | none | Read orders changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `id` | `updated_at` | Totals in the store's currency; customer name and email from the order |
| `products` | `id` |  | Option and category IDs as JSON |
| `categories` | `id` |  |  |

Orders are read in order of change from the time of the last sync (`filter[updated_at][from]`), an hour back for safety. Products and categories are read whole on each sync. Pages of 100 (`page[limit]` and `page[offset]`); the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
