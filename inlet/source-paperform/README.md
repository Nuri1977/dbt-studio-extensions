# Inlet source: Paperform

Reads the forms, their submissions and the spaces of a [Paperform](https://paperform.co) account into a warehouse, through Paperform's REST API (`https://api.paperform.co/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Paperform's API documentation, in the shape it documents. This source has **not been run against a real Paperform account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-paperform-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Paperform**, and fill in the form.

## Signing in

1. **API key**: in Paperform, **Account → Developer**, create a key (on Paperform's paid plans). It is sent as a Bearer token.

**Test source** reads one form (`GET /v1/forms`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Paperform, Account → Developer, create an API key. The API is on Paperform's paid plans. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `forms` | `id` |  |  |
| `submissions` | `id` |  | Every form's submissions; the answers as JSON keyed by question key, payment details in charge |
| `spaces` | `id` |  |  |

The source reads every stream whole on each sync, 100 records a page (`limit` and `skip`); the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
