# Inlet source: Hotjar

A **Hotjar** source for [Rosetta Inlet](../core): reads the surveys of a Hotjar site and their responses, with each answer, through the **Hotjar API v1 (`https://api.hotjar.io/v1`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Hotjar's API reference, in the shape it documents. This source has **not been run against a real Hotjar site yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-hotjar-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Hotjar**, and fill in the form.

## Signing in

Hotjar's API is part of its plans with API access. In Hotjar, open **Organization settings → API access**, make an API client and copy its **client ID** and **client secret**. The connector exchanges them for an access token (`POST /v1/oauth/token`, client credentials grant) and renews it when it runs out. Fill in the **site ID** too. **Test source** lists one survey of the site. Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | The client ID of a Hotjar API client. |
| Client secret | required | The client secret that goes with it. |
| Site ID | required | The ID of the Hotjar site, a number. |
| Start date | none | Read survey responses given on or after this day (YYYY-MM-DD) on the first sync. Empty for every response. Surveys are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `surveys` | `GET /sites/{site_id}/surveys` | `id` | Full refresh |
| `survey_responses` | `GET /sites/{site_id}/surveys/{id}/responses` | `id` | Incremental on `created_time` |

- Both are read 100 at a time, following `next_cursor`. Responses are read for each survey; an incremental sync reads each survey's list again and keeps the responses given since the saved `created_time`.
- A response's answers are kept whole as JSON (`answers`), each with its `question_id`; the survey's questions are in `surveys.questions`.
- Left out for now: heatmaps, recordings (beyond the link on a response), feedback widgets and the user lookup and deletion endpoints.

## Tests

- `npm test`: the config has no problems, sign-in with client credentials, the site ID check, slices, the start filter, **Test source** (signed in, refused credentials, an unknown site) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (364 rows over 2 streams, with one rate limit answer), new data, and an incremental sync (13 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Hotjar's own API reference, in the shape it documents; it was not captured from a real site.
- **Not tested against a real Hotjar site yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
