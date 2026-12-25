# Inlet source: Lightspeed Retail (X-Series)

A **Lightspeed Retail (X-Series)** source for [Rosetta Inlet](../core): reads the sales, products, customers, inventory, outlets and users of a store through the **X-Series API 2.0** (`<store>.retail.lightspeed.app/api/2.0`). Lightspeed Retail R-Series and Lightspeed Restaurant have other APIs and are not covered.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Lightspeed's API documentation, in the shape it documents. This source has **not been run against a real Lightspeed account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-lightspeed-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Lightspeed Retail (X-Series)**, and fill in the form.

## Signing in

1. **Store address**: such as `acme.retail.lightspeed.app`, or just `acme`.
2. **Personal token**: in Lightspeed Retail, **Setup → Personal tokens → Add personal token**. It is sent as a Bearer token.

**Test source** lists the outlets (`GET /api/2.0/outlets`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Store address | required | Your store address, such as acme.retail.lightspeed.app, or just its first part (acme). |
| Personal token | required | Kept in Studio's keystore. Lightspeed Retail → Setup → Personal tokens → Add personal token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `sales` | `id` |  | Line items and payments as JSON |
| `products` | `id` |  |  |
| `customers` | `id` |  | Deleted customers too, with deleted_at |
| `inventory` | `id` |  | One row per product and outlet |
| `outlets` | `id` |  |  |
| `users` | `id` |  |  |

X-Series gives every object a new, larger **version** each time it changes. Each stream is read in version order (`after=<version>`, 500 to a page) and the largest version read is saved, so the next sync reads only what changed since, deleted objects included (`deleted=true`, with `deleted_at` set).

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
