# Inlet source: ShipStation

A **ShipStation** source for [Rosetta Inlet](../core): reads the orders, shipments, stores, carriers and warehouses of a ShipStation account through the **ShipStation API v1** (`https://ssapi.shipstation.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from ShipStation's API documentation, in the shape it documents. This source has **not been run against a real ShipStation account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-shipstation-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → ShipStation**, and fill in the form.

## Signing in

1. **API key** and **API secret**: in ShipStation, **Account Settings → API Settings** (the account owner makes them). They are sent with Basic auth.

**Test source** lists the account's stores (`GET /stores`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Account Settings → API Settings in ShipStation. |
| API secret | required | Kept in Studio's keystore. The API secret shown beside the key. |
| Start date | none | Read orders changed and shipments made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `orders` | `order_id` | `modify_date` | Addresses and items as JSON; store from the advanced options |
| `shipments` | `shipment_id` | `create_date` | Items, address and weight as JSON |
| `stores` | `store_id` |  | Inactive stores included |
| `carriers` | `code` |  |  |
| `warehouses` | `warehouse_id` |  |  |

Lists are read 100 to a page. ShipStation writes times in US Pacific time with no zone; [hooks.js](hooks.js) reads them as Pacific time (daylight saving included) and writes them in UTC, and sends the `modifyDateStart` and `createDateStart` filters in Pacific time. Each incremental sync reads again from a day before the newest change it saw.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
