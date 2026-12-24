# Inlet source: Jotform

A **Jotform** source for [Rosetta Inlet](../core): reads the account, forms, form questions, submissions and reports of a Jotform account through the **Jotform API** (`https://api.jotform.com/v1`, or the EU and HIPAA addresses).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with template functions in [hooks.js](hooks.js) that read and write Jotform's times. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Jotform's API documentation, in the shape it documents. This source has **not been run against a real Jotform account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-jotform-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Jotform**, and fill in the form.

## Signing in

1. In Jotform, open **My Account → API** (Settings → API) and **Create New Key**. **Read Access** is enough.
2. Pick the region your account lives in: `api.jotform.com` for most accounts, `eu-api.jotform.com` for an EU account (you sign in at eu.jotform.com), `hipaa-api.jotform.com` for a HIPAA account. A key works only at its own region's address.

The key is sent as the `APIKEY` header. **Test source** asks for the account (`GET /user`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Region | `api.jotform.com` | Standard, EU or HIPAA. |
| Start date | none | Read submissions made after this day. Empty for all. |
| Read edited submissions | on | Each incremental sync also reads submissions edited since the last one. |
| Jotform API time zone | `America/New_York` | Jotform writes its times without a zone; this is the zone they are read in. |
| Minutes to read again | `60` | Each incremental sync also reads submissions from this many minutes before the saved cursor. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `user` | `GET /user` | `username` | Full refresh |
| `forms` | `GET /user/forms` | `id` | Full refresh |
| `questions` | `GET /form/{id}/questions` | `form_id`, `qid` | Full refresh |
| `submissions` | `GET /user/submissions` | `id` | Incremental on `changed_at` |
| `reports` | `GET /user/reports` | `id` | Full refresh |

- **Paging**: forms and submissions by `offset` and `limit=1000` (their most), ordered by `created_at`.
- **Submissions** on an incremental sync are asked for twice, as Jotform's `filter` allows: created after the saved cursor (`{"created_at:gt": ...}`) and, if chosen, edited after it (`{"updated_at:gt": ...}`). `changed_at` is the edit time, or the creation time for a submission never edited. Answers are kept whole as JSON, keyed by question ID (see `questions`), with each answer's name, label, type and value.
- **Times**: Jotform writes times like `2025-03-04 09:15:00`, without a zone, in its server's time (US Eastern, by Jotform's own support pages). They are read in the zone you set and written as timestamps with a time zone; the filters are sent the same way.
- **Questions** come for every form that is not deleted, keyed by form and question ID; every property of a question (options, validation, sub-labels) is in `properties` (JSON).
- Jotform counts API calls per day by plan and answers HTTP 429 when they are used up; it is retried, and **Test source** says so.
- Left out for now: form properties, files and uploads, folders, sub-users, history and usage.

## Tests

- `npm test`: the config has no problems, sign-in and regions, Jotform's times both ways across daylight saving, the submission filters and slices, **Test source** (signed in, refused key, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 30 forms, 2 of them deleted, 6 questions each, 2,400 submissions and 12 reports on the EU address, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (2,451 rows over 5 streams), new and edited submissions, and an incremental sync (8 submissions; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Jotform's own API documentation (api.jotform.com/docs), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Jotform account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
