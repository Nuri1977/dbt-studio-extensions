# Inlet source: SurveySparrow

Reads the surveys, their responses and the contacts of a [SurveySparrow](https://surveysparrow.com) account into a warehouse, through SurveySparrow's REST API (`https://api.surveysparrow.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from SurveySparrow's API documentation, in the shape it documents. This source has **not been run against a real SurveySparrow account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-surveysparrow-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SurveySparrow**, and fill in the form.

## Signing in

1. **Access token**: in SurveySparrow, **Settings → Apps & Integrations → Create a custom app**, give it read scopes for surveys, responses and contacts, and copy the token. It is sent as a Bearer token.

**Test source** reads one survey (`GET /v3/surveys`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. In SurveySparrow, Settings → Apps & Integrations → Create a custom app, give it read scopes for surveys, responses and contacts, and copy its access token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `surveys` | `id` |  |  |
| `responses` | `id` |  | Every survey's responses; the answers as JSON |
| `contacts` | `id` |  |  |

The source reads every stream whole on each sync, 100 records a page; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
