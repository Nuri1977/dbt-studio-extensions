# Inlet source: Delighted

A **Delighted** source for [Rosetta Inlet](../core): reads survey responses, people, unsubscribes and bounces of a Delighted project through the **Delighted REST API v1** (`https://api.delighted.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Delighted's API reference, in the shape it documents. This source has **not been run against a real Delighted account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-delighted-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Delighted**, and fill in the form.

## Signing in

Delighted's API takes an **API key**, sent with HTTP basic auth: the key as the user name and an empty password. Each Delighted project has its own key, and a key reads only its project, so make one connection per project.

1. In the Delighted app, pick the project in the top left-hand corner.
2. Get that project's API key from the app's API settings; Delighted's documentation says to ask your account admin for it.
3. Paste it into the form.

Delighted has no read-only keys or scopes. It is kept in Studio's keystore. A plan without API access answers 403. **Test source** asks for one person (`GET /people.json?per_page=1`); Delighted has no "who am I" call, so the message cannot name the account.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Start date | none | Read survey responses created or changed on or after this day, and unsubscribes and bounces from this day (YYYY-MM-DD). Empty for everything. People are always read whole. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `survey_responses` | `GET /survey_responses.json` | `id` | Incremental on `changed_at` (new and changed responses) |
| `people` | `GET /people.json` | `id` | Full refresh |
| `unsubscribes` | `GET /unsubscribes.json` | `person_id` | Incremental on `unsubscribed_at` |
| `bounces` | `GET /bounces.json` | `person_id`, `bounced_at` | Incremental on `bounced_at` |

- **Paging.** Survey responses, unsubscribes and bounces are read 100 to a page (`per_page=100`, Delighted's most) with `page=1, 2, …`, until a short page. People are paged with a cursor: the `rel="next"` link of each answer's `Link` header (with Delighted's `page_info`).
- **Survey responses** are read in two parts. New ones: `since` (created on or after the saved cursor, or the start date) and `until` (the time the sync started), oldest first (`order=asc`). Changed ones: `updated_since` and `updated_until`, oldest change first (`order=asc:updated_at`). The second part is only asked for when there is a cursor or a start date (with neither, the first part reads every response). Delighted's `updated_at` is null for a response that was never changed, so `changed_at` is `updated_at`, or `created_at` when it is null; it is the saved cursor. A response that is both new and changed is read once. Bounding each read with `until` keeps pages from moving while they are read.
- Notes and tags changed on a response change its `updated_at`, so they come with the changed responses. Notes come expanded (Delighted's default); the person is kept as `person_id`, so join `people` for the email and name. `person_properties`, `notes`, `tags` and `additional_answers` (each with its question) are JSON.
- **Unsubscribes** and **bounces** come oldest first and are asked for with `since` (the saved cursor, or the start date) and `until`. Delighted's `since` is inclusive, so each incremental sync reads the last record of the one before again; the key keeps it once.
- **People** are read whole each sync: Delighted only filters people on when they were created, and their `last_sent_at`, `last_responded_at` and `next_survey_scheduled_at` change.
- Times are Unix seconds in Delighted's answers; they become timestamps with a time zone.
- Rate limits (HTTP 429) are waited out with Delighted's `Retry-After` and retried.
- Left out for now: metrics (`GET /metrics.json`; an aggregate whose fields depend on the survey type, which you can work out from `survey_responses`), autopilot configurations and memberships, and the trend filter.

## Tests

- `npm test`: the config has no problems, basic auth with the key and an empty password, error texts, the two-part survey response read (`since` and `updated_since`, each bounded), page-number and Link-header paging, row mapping (`changed_at`), **Test source** (signed in, a refused key, an empty key), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 1,250 survey responses (50 created in 2024, 305 changed), 600 people, 235 unsubscribes and 140 bounces, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (2,130 rows over 4 streams), three new and two changed responses, a new person, two new unsubscribes and a bounce, and an incremental sync (11 rows in the incremental streams; people read whole, 601). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Delighted's own API reference (REST API v1), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Delighted account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
