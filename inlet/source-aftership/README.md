# Inlet source: AfterShip

An **AfterShip** source for [Rosetta Inlet](../core): reads the trackings, their checkpoints and the couriers of an AfterShip account through the **AfterShip Tracking API**, version 2024-04 (`https://api.aftership.com/tracking/2024-04`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from AfterShip's API documentation, in the shape it documents. This source has **not been run against a real AfterShip account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-aftership-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → AfterShip**, and fill in the form.

## Signing in

1. **API key**: in AfterShip, **Settings → API keys**. It is sent in the `as-api-key` header.

**Test source** lists the account's couriers (`GET /couriers`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An AfterShip API key: Settings → API keys (aftership.com/settings/api-keys). |
| Start date | none | Read trackings made and changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `trackings` | `id` | `updated_at` | Customers and estimated delivery as JSON |
| `checkpoints` | `tracking_id`, `checkpoint_time` | `tracking_updated_at` | One row per tracking event, from each tracking |
| `couriers` | `slug` |  | The couriers switched on in the account |

Trackings are read 100 to a page, following each page's cursor. Without `created_at_min` AfterShip only lists trackings made in the last 30 days, so every read sends the start date as `created_at_min`, and `updated_at_min` from a day before the newest change read. Checkpoints come from the same pages as trackings.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
