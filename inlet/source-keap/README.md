# Inlet source: Keap

A **Keap** (formerly Infusionsoft) source for [Rosetta Inlet](../core): reads the contacts, companies, opportunities, orders, products and tags of a Keap account through the **Keap REST API v1** (`https://api.infusionsoft.com/crm/rest/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Keap's API documentation, in the shape it documents. This source has **not been run against a real Keap account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-keap-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Keap**, and fill in the form.

## Signing in

Make a **Personal Access Token** (in the Keap developer portal) or a **Service Account Key** (Keap Pro and Max: **Settings → API**). It is sent as the `X-Keap-API-Key` header and reads what its user can see. A legacy API key does not work with the REST API.

**Test source** reads the key's user (`GET /oauth/connect/userinfo`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Start date | none | Read contacts and orders updated on or after this day. Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contacts` | `id` | `last_updated` | With email addresses, tag IDs and custom fields |
| `companies` | `id` | | |
| `opportunities` | `id` | | |
| `orders` | `id` | `modification_date` | With order items |
| `products` | `id` | | |
| `tags` | `id` | | |

Lists are read 1,000 to a page; each incremental sync asks for records updated since a minute before the newest one already read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
