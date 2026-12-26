# Inlet source: Aha!

Reads the features, ideas, releases and workspaces (products) of an [Aha!](https://www.aha.io) account into a warehouse, through Aha!'s REST API (`https://<domain>.aha.io/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Aha!'s API documentation, in the shape it documents. This source has **not been run against a real Aha! account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-aha-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Aha!**, and fill in the form.

## Signing in

1. **Account domain**: the first part of your Aha! address, as in `<domain>.aha.io`.
2. **API key**: in Aha!, **Settings → Personal → Developer → API keys**, generate a key. It is sent as a bearer token and reads what your user can see.

**Test source** reads your user (`GET /api/v1/me`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account domain | required | The first part of your Aha! address, as in <domain>.aha.io. |
| API key | required | Kept in Studio's keystore. An Aha! API key: in Aha!, Settings → Personal → Developer → API keys, generate a key. It reads what your user can see. |
| Start date | none | Read features and ideas changed on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `features` | `id` | `updated_at` | Status, assignee and release taken out of the feature; tags as JSON |
| `ideas` | `id` | `updated_at` | Votes and categories |
| `releases` | `id` |  |  |
| `products` | `id` |  | Aha! workspaces |

Features and ideas are read from the start date, then only those changed since the last one read, less an hour, with `updated_since`. Releases and workspaces are read whole on each sync, 100 records a page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
