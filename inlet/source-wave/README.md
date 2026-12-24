# Inlet source: Wave

A **Wave** source for [Rosetta Inlet](../core): reads the businesses of a Wave account and, for each business, its customers, invoices, products and services, chart of accounts and vendors through **Wave's public GraphQL API** (`https://gql.waveapps.com/graphql/public`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Wave's API documentation, in the shape it documents. This source has **not been run against a real Wave account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-wave-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Wave**, and fill in the form.

## Signing in

1. **Access token**: on [developer.waveapps.com](https://developer.waveapps.com), **Manage applications → Create an application**, then on the app's page **Create token** for a full access token for your own Wave account. An OAuth access token works too, with the scopes `business:read customer:read invoice:read product:read account:read vendor:read`. It is sent as a Bearer token.
2. **Businesses**: leave empty to read every business the token can see, or list business IDs separated by commas.

**Test source** asks for the token's businesses. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. A full access token of a Wave app (developer.waveapps.com → Manage applications → your app → Create token), or an OAuth access token with the scopes business:read, customer:read, invoice:read, product:read, account:read and vendor:read. |
| Businesses | none | The IDs of the businesses to read, separated by commas. Empty for every business the token can see. |
| Start date | none | Read invoices changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `businesses` | `id` |  |  |
| `customers` | `id` |  | Per business, with outstanding and overdue amounts |
| `invoices` | `id` | `modified_at` | Per business, totals without line items |
| `products` | `id` |  | Per business: products and services |
| `accounts` | `id` |  | Per business: the chart of accounts |
| `vendors` | `id` |  | Per business |

Lists are read 100 to a page; each incremental sync asks every business for invoices changed after a minute before the newest one already read. Amounts are numbers in the business's or the invoice's currency.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
