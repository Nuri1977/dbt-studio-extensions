# Inlet source: Polar

Reads the products, customers, orders and subscriptions of a [Polar](https://polar.sh) organization into a warehouse, through Polar's REST API (`https://api.polar.sh/v1`, or the sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Polar's API documentation, in the shape it documents. This source has **not been run against a real Polar account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-polar-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Polar**, and fill in the form.

## Signing in

1. **Organization access token**: in Polar, your organization → **Settings → Developers → New token**, with the `products:read`, `customers:read`, `orders:read` and `subscriptions:read` scopes. It is sent as `Authorization: Bearer <token>`.
2. **Sandbox**: switch on to read `sandbox-api.polar.sh` with a sandbox token.

**Test source** counts your products. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Organization access token | required | Kept in Studio's keystore. In Polar, your organization → Settings → Developers → New token, with the products:read, customers:read, orders:read and subscriptions:read scopes. It starts with polar_oat_. |
| Sandbox | `false` | Read the sandbox environment (sandbox-api.polar.sh) instead of production. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `products` | `id` |  | Products with their prices as JSON; archived ones too |
| `customers` | `id` |  |  |
| `orders` | `id` |  | Amounts in the smallest unit of the currency (cents), with the billing reason |
| `subscriptions` | `id` |  | Status, amount and the current period |

The API has no filter for what changed, so every stream is read whole on each sync, 100 records a page, up to the last page the API reports; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
