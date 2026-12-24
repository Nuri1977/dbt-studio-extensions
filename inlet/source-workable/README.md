# Inlet source: Workable

A **Workable** source for [Rosetta Inlet](../core): reads jobs, candidates, job activities, members, external recruiters, pipeline stages, disqualification reasons, events and, if you choose, departments and requisitions of a Workable account through the **Workable API** (SPI v3, `https://<subdomain>.workable.com/spi/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines in [hooks.js](hooks.js) that take a list from either of the shapes Workable sends. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Workable's API reference, in the shape it documents. This source has **not been run against a real Workable account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-workable-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Workable**, and fill in the form.

## Signing in

1. In Workable, **Settings → Integrations → Apps → Access token → Generate new token** (an account admin can do this).
2. Give it the read scopes **r_jobs** and **r_candidates**, plus **r_account** for departments and **r_requisitions** for requisitions if you sync them.
3. Copy the token at once.

The token goes in the `Authorization: Bearer` header and is kept in Studio's keystore. **Test source** asks for one job (`GET /jobs?limit=1`).

## Settings

| Field | Default | Notes |
|---|---|---|
| Account subdomain | required | `acme` for `acme.workable.com`; a Workable address works too. |
| Access token | required | Kept in Studio's keystore. |
| Start date | all history | Read jobs and candidates updated on or after this day, and events from this day (YYYY-MM-DD). |
| Minutes to read again | `10` | Each incremental sync also reads jobs and candidates updated this many minutes before the saved cursor. |
| Read job activities | on | Adds `job_activities`, one request per job read. |
| Read departments | off | Needs `r_account` and Workable's employee management features. |
| Read requisitions | off | Needs `r_requisitions` and Workable's Hiring Plan. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `jobs` | `GET /jobs?state=…` (draft, published, closed and archived) | `id` | Incremental on `updated_at` |
| `candidates` | `GET /candidates` | `id` | Incremental on `updated_at` |
| `job_activities` (if chosen) | `GET /jobs/{shortcode}/activities` | `id` (made when Workable gives none) | Incremental on `created_at` |
| `members` | `GET /members?status=all` | `id` | Full refresh |
| `recruiters` | `GET /recruiters` | `id` | Full refresh |
| `stages` | `GET /stages` | `slug` | Full refresh |
| `disqualification_reasons` | `GET /disqualification_reasons` | `id` | Full refresh |
| `events` | `GET /events?include_cancelled=true` | `id` | Full refresh |
| `departments` (if chosen) | `GET /departments` | `id` | Full refresh |
| `requisitions` (if chosen) | `GET /requisitions` | `id` | Full refresh |

- **Paging**: 100 a page, following each answer's `paging.next` address (which may be on `www.workable.com`) until there is none.
- **Jobs and candidates** are asked for with `updated_after` (Unix time) from the saved cursor less **Minutes to read again**. Workable lists only published jobs unless asked, so each job state is read in turn.
- **Job activities** are read for the jobs read in the same sync, and only those on or after the saved cursor are kept. Workable's reference lists no ID for an activity, so a key is made from the job, time, action, candidate and member.
- Members include inactive ones. Events include cancelled ones.
- Rate limits (HTTP 429, with Workable's `X-Rate-Limit-*` headers; 10 requests in 10 seconds for an account token) are retried after the reset time.
- Left out for now: candidate detail (resume, answers, comments, ratings per candidate), offers, custom attributes, the employee (HRIS) endpoints and webhooks.

## Tests

- `npm test`: the config has no problems, the subdomain from any Workable address, the token, both list shapes, the stream choices and cursors, `updated_after` in Unix time, the activity key, **Test source** (signed in, refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 40 jobs, 450 candidates, job activities, 30 members, recruiters, stages, reasons, events, departments and requisitions, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync, new and changed data, and an incremental sync. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Workable's API reference, in the shape it documents; it was not captured from a real account. The reference does not name the list key of members, recruiters, stages, disqualification reasons and events, so both shapes are taken.
- **Not tested against a real Workable account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
