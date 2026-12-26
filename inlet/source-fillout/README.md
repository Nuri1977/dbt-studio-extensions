# Inlet source: Fillout

Reads the forms of a [Fillout](https://www.fillout.com) account and the submissions of each form into a warehouse, through Fillout's REST API (`https://api.fillout.com/v1/api`, or `eu-api.fillout.com` for the EU region).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Fillout's API documentation, in the shape it documents. This source has **not been run against a real Fillout account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-fillout-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Fillout**, and fill in the form.

## Signing in

1. **API key**: in Fillout, **Settings → Developer**, create a key. It is sent as a Bearer token.
2. **EU data region**: on if your account keeps its data in the EU.

**Test source** lists the forms (`GET /v1/api/forms`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. In Fillout, Settings → Developer (or a form → Integrate → API), create an API key. |
| EU data region | `false` | On if your Fillout account keeps its data in the EU (eu-api.fillout.com). |
| Start date | none | Read submissions made on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `forms` | `form_id` |  |  |
| `submissions` | `submission_id` | `submission_time` | Every form's finished submissions; the answers as a JSON list of questions with their values |

Submissions are read from the time of the last sync (`afterDate`), an hour back for safety, 150 a page, oldest first. An answer edited after the last sync is not read again unless its submission time is in that window. Forms are read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
