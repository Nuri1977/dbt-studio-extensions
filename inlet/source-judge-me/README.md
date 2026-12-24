# Inlet source: Judge.me

A **Judge.me** source for [Rosetta Inlet](../core): reads the reviews, products and shop details of a Judge.me shop through the **Judge.me API v1** (`https://judge.me/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Judge.me's API documentation, in the shape it documents. This source has **not been run against a real Judge.me account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-judge-me-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Judge.me**, and fill in the form.

## Signing in

1. **Shop domain**: the shop's domain in its platform, such as `my-shop.myshopify.com` (a pasted address works too).
2. **Private API token**: in Judge.me, **Settings → Integrations → View API token**. It is sent as the `api_token` query parameter, with `shop_domain`.

**Test source** reads the shop's details (`GET /shops/info`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Shop domain | required | The shop's domain in its platform, such as my-shop.myshopify.com. |
| Private API token | required | Kept in Studio's keystore. In Judge.me: Settings → Integrations → View API token (the private one). |
| Start date | none | Keep reviews changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `reviews` | `id` | `updated_at` | Reviewer as JSON too; hidden and spam reviews included |
| `products` | `id` |  |  |
| `shop` | `id` |  | One row |

Lists are read 100 to a page. Judge.me's review list has no date filter, so each incremental sync reads every page again and keeps the reviews changed from a day before the newest change it saw.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
