# Inlet source: Avalara AvaTax

An **Avalara AvaTax** source for [Rosetta Inlet](../core): reads the companies of an AvaTax account and, for each company, its transactions, customers, items and nexus through the **AvaTax REST API v2** (`https://rest.avatax.com/api/v2`, or `sandbox-rest.avatax.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Avalara's API documentation, in the shape it documents. This source has **not been run against a real Avalara account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-avalara-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Avalara AvaTax**, and fill in the form.

## Signing in

1. **Account ID**: the ten-digit number at the top of the AvaTax site.
2. **License key**: **Settings → License and API keys → Generate license key**. Generating a new key stops the old one working, so keep it somewhere safe. The account ID and key are sent with HTTP Basic and read every company of the account.
3. **Environment**: `production` or `sandbox`, the one the account is in.

**Test source** calls `GET /utilities/ping` and checks that AvaTax accepted the credentials. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | Your AvaTax account ID, the ten digits shown at the top of the AvaTax site (Settings → License and API keys). |
| License key | required | Kept in Studio's keystore. A license key of the account: Settings → License and API keys → Generate license key. Generating a new one stops the old one working. |
| Environment | `production` | production (rest.avatax.com) or sandbox (sandbox-rest.avatax.com). |
| Start date | none | Read transactions changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `companies` | `id` |  |  |
| `transactions` | `id` | `modified_date` | Per company: sales and purchase documents, their totals and status, without lines |
| `customers` | `id` |  | Per company: exemption customers |
| `items` | `id` |  | Per company |
| `nexus` | `id` |  | Per company: where the company collects tax |

Lists are read 1,000 to a page with the API's next links; each incremental sync asks every company for transactions changed after a minute before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
