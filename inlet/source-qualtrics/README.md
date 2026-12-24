# Inlet source: Qualtrics

A **Qualtrics** source for [Rosetta Inlet](../core): reads surveys, survey questions, survey responses, distributions and, if you choose, users, groups, XM Directory directories, mailing lists and contacts of a Qualtrics account through the **Qualtrics API v3** (`https://<datacenter>.qualtrics.com/API/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with hooks in [hooks.js](hooks.js) for the sign-in and for the response export. It talks to the API with Node's own `fetch` and unpacks the export with Node's own `zlib`, so it bundles no library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Qualtrics' API reference, in the shape it documents. This source has **not been run against a real Qualtrics account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-qualtrics-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Qualtrics**, and fill in the form.

## Signing in

1. **Datacenter**: in Qualtrics, **Account Settings → Qualtrics IDs**; the User box shows your datacenter ID (`iad1`, `fra1`, `ca1` ...). You can also paste your organization's Qualtrics address (`yourorg.iad1.qualtrics.com`). Only `qualtrics.com` hosts are accepted.
2. Either an **API token** (Account Settings → Qualtrics IDs → API → Generate Token; your organization must have API access turned on for you), sent as the `X-API-TOKEN` header and reading what its user can read;
3. or an **OAuth client** with the client credentials grant (Account Settings → Qualtrics IDs → OAuth Client Manager, for Brand Administrators), on the same datacenter. An access token is asked for at `https://<host>/oauth2/token` with the scopes you list, kept for its hour, and renewed.

**Test source** asks who you are (`GET /whoami`). The token or client secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Datacenter ID or host | required | `iad1`, `fra1` ... or `yourorg.iad1.qualtrics.com`. |
| Sign in with | API token | An API token, or an OAuth client (ID, secret, scopes). |
| Start date | none | Read responses last changed on or after this day. Empty for all. |
| Survey IDs | none | Only these surveys (`SV_...`, separated by commas). Empty for every survey the sign-in can see. |
| Minutes to read again | `5` | Each incremental sync also reads responses changed this many minutes before the saved cursor. |
| Read users and groups | off | Adds `users` and `groups` (needs a Brand Administrator). |
| Read XM Directory | off | Adds `directories`, `mailing_lists` and `contacts`. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `surveys` | `GET /surveys` | `id` | Full refresh |
| `survey_questions` | `GET /survey-definitions/{id}/questions` | `survey_id`, `question_id` | Full refresh |
| `responses` | `POST /surveys/{id}/export-responses`, then its progress and file | `response_id` | Incremental on `last_modified_date` |
| `distributions` | `GET /distributions?surveyId=` | `id` | Full refresh |
| `users` (if chosen) | `GET /users` | `id` | Full refresh |
| `groups` (if chosen) | `GET /groups` | `id` | Full refresh |
| `directories` (if chosen) | `GET /directories` | `directory_id` | Full refresh |
| `mailing_lists` (if chosen) | `GET /directories/{id}/mailinglists` | `mailing_list_id` | Full refresh |
| `contacts` (if chosen) | `GET /directories/{id}/contacts` | `directory_id`, `contact_id` | Full refresh |

- **Paging**: every list follows the `result.nextPage` address Qualtrics gives, until it is null.
- **Responses** come only as an export job, one per survey and sync: a JSON export (`compress: true`), sorted by last modified date, from the saved cursor less **Minutes to read again** (or the start date) to the time the sync started (`startDate` inclusive, `endDate` exclusive). The job's progress is checked (quickly at first, then every 10 seconds, about two hours at most), then its zip file is downloaded and its JSON read. Each response's own fields become columns (dates, status, progress, duration, location, recipient ...), and all of them are kept in `values`, `labels`, `displayed_fields` and `displayed_values` (JSON).
- Questions keep their choices, matrix answers, recode values, validation and configuration as JSON. Distributions keep their stats and embedded data as JSON.
- Times are timestamps with a time zone. Errors come as `meta.error.errorMessage`; HTTP 429 is retried with a growing wait.
- Left out for now: survey flow and blocks, embedded data and quotas, contact transactions, XM Directory samples, and response imports or changes (this source only reads).

## Tests

- `npm test`: the config has no problems, datacenter hosts, export times, zip files, streams and options, **Test source** (API token, OAuth client, refused, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 105 surveys over two pages with 8 questions each, 3,000 responses in five of them, 20 distributions, 30 users, 4 groups, a directory with 3 mailing lists and 250 contacts, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (4,253 rows over 9 streams, 105 export jobs), new and changed data, and an incremental sync (12 responses; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Qualtrics' own API reference (api.qualtrics.com), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Qualtrics account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
