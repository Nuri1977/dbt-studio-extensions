# Inlet source: Survicate

Reads the surveys, their questions and their responses of a [Survicate](https://survicate.com) workspace into a warehouse, through Survicate's Data Export API (`https://data-api.survicate.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Survicate's API documentation, in the shape it documents. This source has **not been run against a real Survicate account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-survicate-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Survicate**, and fill in the form.

## Signing in

1. **API key**: in Survicate, **Settings → Organization → Access Keys**; organization owners and workspace admins can see it. It is sent as `Authorization: Basic <key>`, as Survicate asks.

**Test source** lists one survey (`GET /v2/surveys`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Data Export API key: in Survicate, Settings → Organization → Access Keys (organization owners and workspace admins can see it). |
| Start date | none | Read responses collected on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `surveys` | `id` |  | Launch dates and response limit taken out of launch |
| `questions` | `survey_id`, `id` |  | Answer choices, matrix columns and form fields as JSON; keyed by survey and question |
| `responses` | `uuid` | `collected_at` | Answers and respondent attributes as JSON |

Responses are read per survey, from an hour before the last one read to now; surveys and questions are read whole. Pages are 100 records, followed by `next_url`. Survicate allows 1,000 requests a minute; answers 429 are waited out and retried. Respondent attributes come back only for names asked for, so this source keeps the ones Survicate sends with each response.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
