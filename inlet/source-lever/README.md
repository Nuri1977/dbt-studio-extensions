# Inlet source: Lever

A **Lever** source for [Rosetta Inlet](../core): reads opportunities, postings, requisitions, users, stages, archive reasons, sources, tags, and each opportunity's offers, interviews and feedback from a Lever account through the **Lever API v1** (`https://api.lever.co/v1`, or `https://api.sandbox.lever.co/v1` for a sandbox).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Lever's API reference, in the shape it documents. This source has **not been run against a real Lever account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-lever-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Lever**, and fill in the form.

## Signing in

Lever's API takes an **API key** as the user name of HTTP Basic sign-in, with an empty password.

1. In Lever, **Settings → Integrations and API → API Credentials → Generate new key** (a Super Admin can do this).
2. Give the key read access to the endpoints of the streams you sync: opportunities, postings, requisitions, users, stages, archive reasons, sources, tags, offers, interviews and feedback.
3. Copy the key; Lever shows it only once.

A sandbox account has its own keys: pick **sandbox** as the environment for those. Lever's OAuth sign-in is for partner apps and is not offered here.

**Test source** lists one opportunity (`GET /opportunities?limit=1`), which checks the key and its access to opportunities. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Environment | `production` | `production` (api.lever.co) or `sandbox` (api.sandbox.lever.co). |
| Start date | none | Read opportunities (and their offers, interviews and feedback) updated on or after this day (YYYY-MM-DD). Empty for all history. The other streams are always read whole. |
| Minutes to read again | `10` | Each incremental sync also reads opportunities updated this many minutes before the saved cursor. |
| Read offers, interviews and feedback | on | Adds the `offers`, `interviews` and `feedback` streams, read one opportunity at a time. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `opportunities` | `GET /opportunities` | `id` | Incremental on `updated_at` |
| `postings` | `GET /postings` | `id` | Full refresh |
| `requisitions` | `GET /requisitions` | `id` | Full refresh |
| `users` | `GET /users?includeDeactivated=true` | `id` | Full refresh |
| `stages` | `GET /stages` | `id` | Full refresh |
| `archive_reasons` | `GET /archive_reasons` | `id` | Full refresh |
| `sources` | `GET /sources` | `text` | Full refresh |
| `tags` | `GET /tags` | `text` | Full refresh |
| `offers` (if chosen) | `GET /opportunities/:id/offers` | `id` | Full refresh |
| `interviews` (if chosen) | `GET /opportunities/:id/interviews` | `id` | Full refresh |
| `feedback` (if chosen) | `GET /opportunities/:id/feedback` | `id` | Full refresh |

- **Paging**: 100 records a page (`limit=100`, Lever's most); the next page is asked for with the opaque `next` token of the page before as `offset`, while `hasNext` is true.
- **Opportunities** are asked for with `updated_at_start` (milliseconds, inclusive): the saved cursor less **Minutes to read again**, or the start date. Lever lists them newest first by creation, not by update, so the cursor is saved when the read ends. Archived opportunities are read too (`archived_at`, `archive_reason`).
- **Offers, interviews and feedback** are listed by Lever one opportunity at a time, so these streams ask for each opportunity updated since the start date, on every sync (three requests per opportunity). Each row carries its `opportunity_id`. Switch them off on a large account if you do not need them.
- An opportunity's `contact` is the person: one person can have several opportunities. Users, owners, followers, stages and archive reasons are IDs; join them to `users`, `stages` and `archive_reasons`.
- Times are numbers of milliseconds in Lever's answers and are written as timestamps with a time zone.
- Rate limits (HTTP 429; Lever allows about 10 requests a second for a key) are retried with a growing wait.
- Left out for now: applications (deprecated as a list), contacts, panels, resumes and files, notes, referrals, EEO responses, deleted opportunities, feedback and form templates, audit events, and OAuth sign-in.

## Tests

- `npm test`: the config has no problems, sign-in (Basic, trimmed key, empty password), the environment's host, paging by `next` token while `hasNext`, the `updated_at_start` filter in milliseconds, the per-opportunity streams and their switch, row mapping, **Test source** (signed in, refused key, a key without access), paging with a 429 on the way, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 300 opportunities (20 last updated in 2024), 45 postings, 30 requisitions, 25 users (3 deactivated), stages, archive reasons, sources, tags, and offers, interviews and feedback under the opportunities, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (760 rows over 11 streams), new and changed data, and an incremental sync (6 opportunities; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Lever's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Lever account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
