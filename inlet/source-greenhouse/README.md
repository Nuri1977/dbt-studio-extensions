# Inlet source: Greenhouse

A **Greenhouse** source for [Rosetta Inlet](../core): reads candidates, applications, jobs, job posts, offers, interviews, scorecards, users, departments and offices of a Greenhouse Recruiting account through Greenhouse's **Harvest API v3** (`https://harvest.greenhouse.io/v3`).

Harvest v3 is the current version. Greenhouse retired Harvest v1 and v2 (`/v1/...`, signed in with an API key) on August 31, 2026, so this source speaks only v3, signed in with OAuth client credentials.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

> **Tested on sample data only.** The tests run against recorded responses written from Greenhouse's Harvest v3 documentation, in the shape it documents. This source has **not been run against a real Greenhouse account yet**.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-greenhouse-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Greenhouse**, and fill in the form.

## Signing in

A Harvest V3 (OAuth) credential: its client ID and secret get an access token from `https://auth.greenhouse.io/token` (client credentials grant, the ID and secret as HTTP Basic), which the source sends as `Authorization: Bearer …` and renews when it runs out (about an hour) or after a 401.

1. Sign in to Greenhouse Recruiting as a user who may manage API credentials (usually a Site Admin).
2. Open **Configure** (the gear) **→ Dev Center → API Credentials**, and choose to create new API credentials.
3. Pick **Harvest V3 (OAuth)** as the type, and save it.
4. Give the credential the **list** scopes of the streams you want: `harvest:candidates:list`, `harvest:applications:list`, `harvest:jobs:list`, `harvest:job_posts:list`, `harvest:offers:list`, `harvest:interviews:list`, `harvest:scorecards:list`, `harvest:users:list`, `harvest:departments:list` and `harvest:offices:list`. **Test source** lists one user, so it needs at least `harvest:users:list`.
5. Copy the **Client ID** and **Client Secret** into the form. The secret is kept in Studio's keystore.
6. Optional: **Act as user ID**. Without it, the source reads as the service user Greenhouse makes for the credential. Greenhouse's list endpoints answer only for Site Admins, so if you set a user, pick a Site Admin; to read private notes on scorecards and offers, that user needs the advanced permission to see private notes, private fields and salary info.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | Of a Harvest V3 (OAuth) credential. |
| Client secret | required | Of the same credential. Kept in Studio's keystore. |
| Act as user ID | none | Sent as `sub` with the token request, so the token reads as that Greenhouse user (a Site Admin). Empty for the credential's own service user. |
| Start date | none | Read only records changed on or after this day (YYYY-MM-DD). Empty for all history. |
| Minutes to read again | `10` | Each incremental sync also reads records changed this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `candidates` | `GET /v3/candidates` | `id` | incremental, `updated_at` |
| `applications` | `GET /v3/applications` | `id` | incremental, `updated_at` |
| `jobs` | `GET /v3/jobs` | `id` | incremental, `updated_at` |
| `job_posts` | `GET /v3/job_posts` | `id` | incremental, `updated_at` |
| `offers` | `GET /v3/offers` | `id` | incremental, `updated_at` |
| `interviews` | `GET /v3/interviews` | `id` | incremental, `updated_at` |
| `scorecards` | `GET /v3/scorecards` | `id` | incremental, `updated_at` |
| `users` | `GET /v3/users` | `id` | incremental, `updated_at` |
| `departments` | `GET /v3/departments` | `id` | incremental, `updated_at` |
| `offices` | `GET /v3/offices` | `id` | incremental, `updated_at` |

- Every list is read 500 to a page (`per_page=500`, the most Greenhouse allows). The next page is the `rel="next"` link of the `Link` header, followed as it is: Greenhouse wants the `cursor` to be the only parameter of a next-page request, so filters go only on the first.
- Each stream asks only for what changed since the saved cursor, `updated_at=gte|<ISO time>` (the operator and time joined by `|`, as Greenhouse's list endpoint guide writes it), from the cursor less **Minutes to read again**. Greenhouse sorts lists by `id` (newest first), not by time, so the cursor is saved when a stream ends.
- Times are ISO 8601 UTC in the API and timestamps with a time zone in the warehouse; `sent_on`, `starts_on`, `all_day_start_on` and `all_day_end_on` are dates. Phone numbers, email and web addresses, tags, answers, job post questions, ID lists and custom fields are JSON. `candidates.primary_email` is the first of the candidate's email addresses.
- Harvest v3 gives IDs, not nested objects: applications carry `candidate_id`, `job_id`, `source_id` and the like; scorecards carry `application_id` (join to applications for the candidate). Offers include every version (older ones have status `Deprecated`).
- Rate limits (HTTP 429, with `Retry-After`; the limit is per 30 seconds) are waited out and retried.
- Left out for now: attachments, notes, emails, EEOC and demographic data, approvals, openings, custom field definitions, sources, rejection reasons, job stages and the other Harvest v3 lists, and deletions (a deleted record stays in the warehouse as last read).

## Tests

- `npm test`: the config has no problems, sign-in (client credentials, Basic, the `sub`), the `updated_at` filter, rows, Link-header paging with the cursor alone, **Test source** on a refused secret and on a credential without the users scope, a token renewed after a 401, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,220 candidates (20 changed before the start date), 1,300 applications, 40 jobs, 55 job posts, 60 offers, 300 interviews, 260 scorecards, 25 users, 8 departments and 5 offices, and one 429) through the Inlet core into a DuckDB warehouse: check, refused secret, discover, a first sync (3,253 rows over 10 streams), new and changed records, and an incremental sync (24 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Greenhouse's own Harvest v3 documentation, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Greenhouse account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not; the `updated_at` filter's exact wire format is the first thing to watch. See [TESTING.md](../../TESTING.md) to test it.
