# Inlet source: Chameleon

Reads the tours, microsurveys, launchers and segments of a [Chameleon](https://www.chameleon.io) account into a warehouse, through Chameleon's REST API (`https://api.chameleon.io/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Chameleon's API documentation, in the shape it documents. This source has **not been run against a real Chameleon account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-chameleon-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Chameleon**, and fill in the form.

## Signing in

1. **API secret**: in Chameleon, **Settings → Integrations → API**; use the secret, not the public token. It is sent in the `X-Account-Secret` header.

**Test source** lists one tour (`GET /v3/edit/tours`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API secret | required | Kept in Studio's keystore. Your Chameleon API secret: in Chameleon, Settings → Integrations → API (the secret, not the public token). It is sent in the X-Account-Secret header. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `tours` | `id` |  | Counts of starts and completions as JSON |
| `microsurveys` | `id` |  | The API calls them surveys |
| `launchers` | `id` |  | Their items as JSON |
| `segments` | `id` |  | Their filters as JSON |

The lists are read newest first, 100 a page, and whole on each sync, as the API has no filter for what changed; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
