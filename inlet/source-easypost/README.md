# Inlet source: EasyPost

An **EasyPost** source for [Rosetta Inlet](../core): reads the shipments, trackers, addresses, refunds and batches of an EasyPost account through the **EasyPost API v2** (`https://api.easypost.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from EasyPost's API documentation, in the shape it documents. This source has **not been run against a real EasyPost account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-easypost-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → EasyPost**, and fill in the form.

## Signing in

1. **API key**: in EasyPost, **Account Settings → API Keys**. A production key reads production data and a test key test data. It is sent with Basic auth, as the user name.

**Test source** reads the first address (`GET /addresses`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A production (or test) API key: Account Settings → API Keys in EasyPost. |
| Start date | none | Read shipments and trackers made on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `shipments` | `id` | `created_at` | Addresses, parcel, rate and label as JSON |
| `trackers` | `id` | `created_at` | Tracking events as JSON |
| `addresses` | `id` |  |  |
| `refunds` | `id` |  |  |
| `batches` | `id` |  |  |

EasyPost lists newest first, 100 to a page; each next page is asked for with `before_id`, the last record of the page before. Shipments and trackers are asked for with `start_datetime`, from a day before the newest one read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
