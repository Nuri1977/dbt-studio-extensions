# Inlet source: Invoice Ninja

An **Invoice Ninja** source for [Rosetta Inlet](../core): reads the clients, invoices, quotes, payments, products and expenses of an Invoice Ninja company through the **Invoice Ninja v5 API** (`<server>/api/v1`), on the hosted service (invoicing.co) or your own server.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Invoice Ninja's API documentation, in the shape it documents. This source has **not been run against a real Invoice Ninja account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-invoice-ninja-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Invoice Ninja**, and fill in the form.

## Signing in

1. **Server address**: `https://invoicing.co` for the hosted service, or your own server's address (version 5).
2. **API token**: in Invoice Ninja, **Settings → Account Management → Integrations → API Tokens → New token**. It is sent in the `X-API-TOKEN` header and reads the company it was made in.

**Test source** reads the first client. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Server address | `https://invoicing.co` | https://invoicing.co for the hosted service, or the address of your own Invoice Ninja server (version 5), such as https://billing.example.com. |
| API token | required | Kept in Studio's keystore. In Invoice Ninja, Settings → Account Management → Integrations → API Tokens → New token. It reads the company the token was made in. |
| Start date | none | Read records changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `clients` | `id` |  |  |
| `invoices` | `id` |  | Status as Invoice Ninja's number; line items as JSON |
| `quotes` | `id` |  |  |
| `payments` | `id` |  | The invoices each payment paid, as JSON |
| `products` | `id` |  |  |
| `expenses` | `id` |  |  |

Each sync asks for records changed from a minute before the newest one it has read (Invoice Ninja's `updated_at` filter, in seconds); the warehouse keeps one row a record. Deleted and archived records stay, with `is_deleted` and `archived_at`.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
