# Inlet source: Formstack

Reads the forms of a [Formstack](https://www.formstack.com) account and the submissions of each form into a warehouse, through Formstack's REST API (`https://www.formstack.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Formstack's API documentation, in the shape it documents. This source has **not been run against a real Formstack account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-formstack-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Formstack**, and fill in the form.

## Signing in

1. **Access token**: in Formstack, **Settings → API**, create an application and copy its access token. It is sent as a bearer token.

**Test source** reads one form (`GET /api/v2/form.json`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. A Formstack API access token: in Formstack, Settings → API, create an application and copy its access token. |
| Start date | none | Read submissions made on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `forms` | `id` |  | Every form the token can see |
| `submissions` | `id` | `timestamp` | Read form by form; the answers are in `data` as JSON, keyed by field id |

Submissions are read form by form from the start date, then only those made after the last one read, less a day, because Formstack reads `min_time` in US Eastern time. Forms are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
