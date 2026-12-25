# Inlet source: Shippo

A **Shippo** source for [Rosetta Inlet](../core): reads the shipments, labels (transactions), orders, refunds and carrier accounts of a Shippo account through the **Shippo API** (`https://api.goshippo.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Shippo's API documentation, in the shape it documents. This source has **not been run against a real Shippo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-shippo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Shippo**, and fill in the form.

## Signing in

1. **API token**: in Shippo, **Settings → Advanced → API**. A live token reads live data and a test token test data. It is sent as `Authorization: ShippoToken …` (pasting it with the `ShippoToken` word works too).

**Test source** reads the first carrier account (`GET /carrier_accounts`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A live (or test) API token: Settings → Advanced → API in Shippo. |
| Start date | none | Read shipments and orders made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `shipments` | `object_id` | `object_created` | Addresses and parcels as JSON; rates left out |
| `transactions` | `object_id` |  | One per label bought |
| `orders` | `object_id` | `placed_at` | Line items as JSON |
| `refunds` | `object_id` |  |  |
| `carrier_accounts` | `object_id` |  |  |

Lists are read 100 to a page, following each page's `next` link. Shipments are asked for with `object_created_gt` and orders with `start_date`, from a day before the newest one read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
