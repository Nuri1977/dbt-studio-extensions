# Inlet source: ShipBob

A **ShipBob** source for [Rosetta Inlet](../core): reads the orders, products, inventory, fulfillment centers and channels of a ShipBob account through the **ShipBob API 1.0** (`https://api.shipbob.com/1.0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from ShipBob's API documentation, in the shape it documents. This source has **not been run against a real ShipBob account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-shipbob-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → ShipBob**, and fill in the form.

## Signing in

1. **Personal access token**: in ShipBob, **Integrations → API Tokens → Generate New Token**. It is sent as a Bearer token.

**Test source** lists the account's channels (`GET /channel`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. In ShipBob: Integrations → API Tokens → Generate New Token. |
| Start date | none | Read orders made on or after this day (YYYY-MM-DD). Empty for all of them. |
| Look-back days | `7` | Each incremental sync reads again the orders made this many days before the newest one read, to pick up their changes (status, shipments). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `id` | `created_date` | Recipient, products, shipments and financials as JSON |
| `products` | `id` |  |  |
| `inventory` | `id` |  | Quantities by fulfillment center as JSON |
| `fulfillment_centers` | `id` |  |  |
| `channels` | `id` |  |  |

Lists are read 250 to a page. ShipBob's orders carry no update time, so orders are read by creation time (`StartDate`), and each incremental sync reads again the orders made in the look-back days before the newest one, to pick up status and shipment changes.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
