# Inlet source: Deel

A **Deel** source for [Rosetta Inlet](../core): reads the contracts, people, invoices, payments and legal entities of a Deel organization through the **Deel REST API v2** (`https://api.letsdeel.com/rest/v2`, or a Deel sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Deel's API documentation, in the shape it documents. This source has **not been run against a real Deel account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-deel-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Deel**, and fill in the form.

## Signing in

1. **API token**: in Deel, **More → Developer center → Tokens → Generate new token**, an organization token with read scopes for contracts, people, invoices and accounting. It is sent as a Bearer token.
2. **Environment**: production, or sandbox for a Deel sandbox account.

**Test source** reads the legal entities (`GET /legal-entities`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Deel organization token: More → Developer center → Tokens → Generate new token (with read scopes). |
| Environment | `production` | production for your real Deel organization; sandbox for a Deel sandbox (api-sandbox.demo.deel.com). |
| Start date | none | Read invoices issued on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `contracts` | `id` |  | Paged by cursor |
| `people` | `id` |  | With their employments as JSON |
| `invoices` | `id` | `issued_at` | Issued on or after the start date |
| `payments` | `id` |  |  |
| `legal_entities` | `id` |  |  |

Lists are read 100 to a page. Each incremental sync asks for invoices issued from a week before the newest one already read, so recent status changes are picked up.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
