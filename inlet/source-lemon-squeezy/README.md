# Inlet source: Lemon Squeezy

A **Lemon Squeezy** source for [Rosetta Inlet](../core): reads the stores, products, variants, customers, orders, order items, subscriptions, subscription invoices, discounts and license keys of a Lemon Squeezy account through the **Lemon Squeezy API v1** (`https://api.lemonsqueezy.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Lemon Squeezy's API documentation, in the shape it documents. This source has **not been run against a real Lemon Squeezy account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-lemon-squeezy-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Lemon Squeezy**, and fill in the form.

## Signing in

1. **API key**: in Lemon Squeezy, **Settings → API**, add a key. A key made in test mode reads test data. It is sent as a Bearer token.

**Test source** reads the key's user (`GET /v1/users/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Lemon Squeezy API key: Settings → API → add a key. A test-mode key reads test data. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `stores` | `id` |  |  |
| `products` | `id` |  |  |
| `variants` | `id` |  |  |
| `customers` | `id` |  |  |
| `orders` | `id` |  | Amounts in cents; the first item as JSON |
| `order_items` | `id` |  |  |
| `subscriptions` | `id` |  | Pause details as JSON |
| `subscription_invoices` | `id` |  |  |
| `discounts` | `id` |  |  |
| `license_keys` | `id` |  | Only the short form of each key |

Lists are read 100 to a page by following `links.next`. The API has no filter on change time, so every sync reads every stream whole. Amounts are whole numbers in cents, as Lemon Squeezy gives them.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
