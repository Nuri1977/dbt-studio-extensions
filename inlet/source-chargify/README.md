# Inlet source: Chargify (Maxio)

A **Chargify** source for [Rosetta Inlet](../core) (the product is now called **Maxio Advanced Billing**): reads the customers, subscriptions, products, invoices and transactions of a site through its API (`https://<site>.chargify.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Maxio's API documentation, in the shape it documents. This source has **not been run against a real Maxio account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-chargify-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Chargify (Maxio)**, and fill in the form.

## Signing in

1. **Site**: your site's address, such as `acme.chargify.com` (or just `acme`); a site in the EU region takes the full address, such as `acme.ebilling.maxio.com`.
2. **API key**: **Config → Integrations → API keys → New API key**. It is sent with HTTP Basic (the key as the user, `x` as the password) and reads the whole site.

**Test source** reads the first customer. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Site | required | Your site's address, such as acme.chargify.com (or just acme). A site in the EU region: the full address, such as acme.ebilling.maxio.com. |
| API key | required | Kept in Studio's keystore. A private API key of the site: Config → Integrations → API keys → New API key. |
| Start date | none | Read customers, subscriptions, invoices and transactions changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `customers` | `id` | `updated_at` |  |
| `subscriptions` | `id` | `updated_at` |  |
| `products` | `id` |  | Archived products too |
| `invoices` | `uid` | `updated_at` | Relationship invoicing (the invoices list) |
| `transactions` | `id` | `created_at` | Payments, charges, refunds and adjustments |

Lists are read 200 to a page. Each incremental sync asks for records changed from a day before the newest one already read (the API reads times in the site's own time zone) and drops the ones older than that.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
