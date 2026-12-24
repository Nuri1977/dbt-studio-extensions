# Inlet source: Lago

A **Lago** source for [Rosetta Inlet](../core): reads the customers, subscriptions, invoices, credit notes, plans, billable metrics and coupons of a Lago billing organization through the **Lago API v1** (`https://api.getlago.com/api/v1`, or a self-hosted Lago's own address).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Lago's API documentation, in the shape it documents. This source has **not been run against a real Lago account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-lago-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Lago**, and fill in the form.

## Signing in

1. **API key**: in Lago, **Developers → API keys**, copy a key. It is sent as a Bearer token and reads the whole organization.
2. **API address**: leave it empty for Lago Cloud; for the EU region use `https://api.eu.getlago.com`, and for a self-hosted Lago the address of its API.

**Test source** reads the first customer (`GET /customers`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An API key of your Lago organization: Developers → API keys. |
| API address | none | Empty for Lago Cloud (api.getlago.com; the EU region is api.eu.getlago.com). A self-hosted Lago: the address of its API, such as https://lago-api.example.com. |
| Start date | none | Read invoices issued on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `customers` | `lago_id` |  |  |
| `subscriptions` | `lago_id` |  | Every status: active, pending, canceled and terminated |
| `invoices` | `lago_id` | `issuing_date` | Issued on or after the start date |
| `credit_notes` | `lago_id` |  |  |
| `plans` | `lago_id` |  | With their charges as JSON |
| `billable_metrics` | `lago_id` |  |  |
| `coupons` | `lago_id` |  |  |

Lists are read 100 to a page; each incremental sync asks for invoices issued from a week before the newest issuing date already read, so status changes of recent invoices are picked up.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
