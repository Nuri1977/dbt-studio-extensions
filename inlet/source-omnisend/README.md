# Inlet source: Omnisend

An **Omnisend** source for [Rosetta Inlet](../core): reads the contacts, campaigns, products and orders of an Omnisend store through the **Omnisend REST API v3** (`https://api.omnisend.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Omnisend's API documentation, in the shape it documents. This source has **not been run against a real Omnisend account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-omnisend-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Omnisend**, and fill in the form.

## Signing in

In Omnisend, open **Store settings → Integrations & API → API keys → Create API key**, give it read access to contacts, campaigns, products and orders, and copy it. It is sent in the `X-API-KEY` header. **Test source** reads one contact (`GET /contacts`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An Omnisend API key: Store settings → Integrations & API → API keys → Create API key. Sent in the X-API-KEY header. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `contact_id` |  | With each channel's consent in `identifiers` |
| `campaigns` | `campaign_id` |  |  |
| `products` | `product_id` |  | Variants as JSON |
| `orders` | `order_id` |  | Sums in cents |

Every stream is a full refresh, read 250 at a time by following `paging.next`. Left out for now: events, carts, categories and segments.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
