# Inlet source: BILL (Bill.com)

A **BILL** (Bill.com) source for [Rosetta Inlet](../core): reads the vendors, customers, bills, invoices, payments and chart of accounts of a BILL organization through **BILL's API v3** (`https://gateway.prod.bill.com/connect/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from BILL's API documentation, in the shape it documents. This source has **not been run against a real BILL account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-bill-com-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → BILL (Bill.com)**, and fill in the form.

## Signing in

BILL's API signs in with a session rather than a token:

1. **User name** and **password**: a BILL user that may use the API, such as an administrator.
2. **Organization ID** and **developer key**: **Settings → Sync & Integrations → Manage Developer Keys**; generate a key there if there is none.
3. **Environment**: `production`, or `sandbox` for a BILL developer sandbox.

Each sync starts a session (`POST /login`) and replaces it every 10 minutes. **Test source** signs in and reads the session. The password and developer key are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| User name | required | The email address of a BILL user that may use the API (an administrator, or a user whose role allows it). |
| Password | required | Kept in Studio's keystore. That user's BILL password. |
| Organization ID | required | The organization to read: Settings → Sync & Integrations → Manage Developer Keys shows it (it starts with 008). |
| Developer key | required | Kept in Studio's keystore. A developer key of the organization: Settings → Sync & Integrations → Manage Developer Keys → Generate. |
| Environment | `production` | production (gateway.prod.bill.com) or sandbox (gateway.stage.bill.com, for a BILL developer sandbox). |
| Start date | none | Read records changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `vendors` | `id` | `updated_time` |  |
| `customers` | `id` | `updated_time` |  |
| `bills` | `id` | `updated_time` | Payables |
| `invoices` | `id` | `updated_time` | Receivables |
| `payments` | `id` | `updated_time` | Payments made to vendors, with the bills they pay |
| `chart_of_accounts` | `id` |  |  |

Lists are read 100 to a page, oldest change first; each incremental sync asks for records changed after a minute before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
