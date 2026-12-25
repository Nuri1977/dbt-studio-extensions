# Inlet source: Gumroad

A **Gumroad** source for [Rosetta Inlet](../core): reads the products, sales and membership subscribers of a Gumroad creator account through the **Gumroad API v2** (`https://api.gumroad.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Gumroad's API documentation, in the shape it documents. This source has **not been run against a real Gumroad account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gumroad-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Gumroad**, and fill in the form.

## Signing in

1. **Access token**: in Gumroad, **Settings → Advanced → Applications**, create an application (any name and redirect address), then **Generate access token**. It is sent as the `access_token` query parameter.

**Test source** reads your user (`GET /v2/user`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. An access token for your own account: Settings → Advanced → Applications → create an application, then Generate access token. |
| Start date | none | Read sales made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `products` | `id` |  | Prices in cents; variants and recurrences as JSON |
| `sales` | `id` | `created_at` | Newest first; variants, offer code and affiliate as JSON |
| `subscribers` | `id` |  | Read for each membership product |

Gumroad filters sales by day, so an incremental sync reads again from the day before the newest sale it has read; the warehouse keeps one row a sale. Prices are whole numbers in cents, as Gumroad gives them.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
