# Inlet source: Smile.io

A **Smile.io** source for [Rosetta Inlet](../core): reads the customers, points transactions, reward fulfillments and points products of a Smile.io loyalty program through the **Smile.io API v1** (`https://api.smile.io/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Smile.io's API documentation, in the shape it documents. This source has **not been run against a real Smile.io account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-smile-io-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Smile.io**, and fill in the form.

## Signing in

1. **Private API key**: in Smile.io, **Settings → Developer tools → API keys** (the API comes with the Plus plan and up). It is sent as a Bearer token.

**Test source** reads the first customer (`GET /customers`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Private API key | required | Kept in Studio's keystore. In Smile.io: Settings → Developer tools → API keys (the private key; Plus plan and up). |
| Start date | none | Read records changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `customers` | `id` | `updated_at` | Points balance and VIP tier |
| `points_transactions` | `id` | `updated_at` | Points earned (positive) and spent (negative) |
| `reward_fulfillments` | `id` | `updated_at` | Rewards given to customers, with their codes |
| `points_products` | `id` |  | Rewards customers can buy with points; the reward as JSON |

Lists are read 250 to a page, following each page's `next_cursor`. Incremental streams are asked for with `updated_at_min`, from a day before the newest change read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
