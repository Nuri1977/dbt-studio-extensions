# Inlet source: Gong

A **Gong** source for [Rosetta Inlet](../core): reads users, workspaces, calls, call details (participants, CRM context, topics, trackers, Gong's AI brief, outline and key points, talk time, comments), call transcripts, scorecards, answered scorecards, keyword and AI trackers and daily user activity through the **Gong API v2** (`https://<your company>.api.gong.io/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with read hooks in [hooks.js](hooks.js) for the lists that Gong answers with **HTTP 404 when nothing matches** (a month without calls, for example), where most APIs answer an empty list. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written from Gong's API reference, in the shape it documents. This source has **not been run against a real Gong company yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-gong-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Gong**, and fill in the form.

## Signing in

A Gong **API key** (an access key and its secret), sent as Basic auth, as the Gong API asks. Only a Gong technical administrator can make one:

1. In Gong, open **Admin center → Settings → Ecosystem → API**.
2. Click **Create** (on the API keys tab). Gong shows the **access key** and the **access key secret**; copy the secret at once, Gong shows it only once.
3. On the same page, copy your company's **API base URL** (it looks like `https://us-12345.api.gong.io`).
4. In the form, paste the base URL, the access key and the secret.

An API key reaches everything the API offers for your company (keys are not limited by scopes). The secret is kept in Studio's keystore. Signing in as an OAuth app is not offered yet.

Gong shares one rate limit across all of a company's keys and integrations: by default 3 requests a second and 10,000 a day. Answers 429 are waited out (Gong's `Retry-After`) and retried.

## Settings

| Field | Default | Notes |
|---|---|---|
| API base URL | `https://api.gong.io` | Your company's address from the API page; a pasted `/v2` is fine. Only `*.gong.io` addresses are accepted. |
| Access key | required | |
| Access key secret | required | Kept in Studio's keystore. |
| Start date | none | Calls that started, scorecards filled in and activity on or after this day (YYYY-MM-DD). Empty for all history, from 2015. |
| Workspace ID | none | Read calls, call details, transcripts and trackers of one workspace only (IDs are in the `workspaces` stream). |
| Include Gong AI scorecards | off | Also read scorecards that Gong AI answered, not only the ones people filled in. |
| Days per request | `30` | Calls, call details, transcripts and daily activity are asked for this many days at a time; the sync saves its place after each window. Each window is at least one request, so a first sync of all history makes a few hundred. |
| Days to read again | `2` | Each incremental sync also reads this many days before where the last one stopped, since Gong adds a call only once it has processed the recording. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `users` | `GET /v2/users` | `id` | Full refresh |
| `workspaces` | `GET /v2/workspaces` | `id` | Full refresh |
| `calls` | `GET /v2/calls?fromDateTime&toDateTime` | `id` | Incremental on `started` |
| `call_details` | `POST /v2/calls/extensive` | `id` | Incremental on `started` |
| `call_transcripts` | `POST /v2/calls/transcript` | `call_id` | Incremental (by window of call start time) |
| `scorecards` | `GET /v2/settings/scorecards` | `scorecard_id` | Full refresh |
| `answered_scorecards` | `POST /v2/stats/activity/scorecards` | `answered_scorecard_id` | Incremental on `review_time` |
| `keyword_trackers` | `GET /v2/settings/trackers` | `tracker_id` | Full refresh |
| `ai_trackers` | `GET /v2/settings/trackers` | `tracker_id` | Full refresh |
| `user_activity_daily` | `POST /v2/stats/activity/day-by-day` | `user_id`, `day` | Incremental on `day` |

- Lists are read 100 to a page (Gong's size), following `records.cursor`: in the query of a GET, beside the `filter` in the body of a POST.
- **Calls**, **call details** and **transcripts** are asked for by windows of call start time (`fromDateTime` included, `toDateTime` not), from the start date (or the saved place less **Days to read again**) to the time the sync started. A window with no calls is Gong's 404 and reads as empty; a 404 without Gong's error body (a wrong address) still fails the sync. Gong filters calls by when they **started**, not when they changed, so a later edit of a call (a new title, say) is not read again once its window is past.
- **Call details** ask for parties, the CRM context (`Extended`: linked accounts and opportunities with their fields), structure, topics, trackers, brief, outline, highlights, call outcome, key points, speakers, interaction stats, questions, video and public comments; nested parts are JSON columns. Media URLs are never asked for (they need their own scope and expire after 8 hours).
- **Transcripts** have no time of their own, so their place is `window_end`, the end of the window of call start times each was read in. Calls without a recording have no transcript.
- **Answered scorecards** are asked for from one day before where the read starts (`reviewFromDate` is a day in the company's time zone), and rows older than that place are dropped. A scorecard edited later keeps its `reviewTime`, so edits are not read again. `overall_score` is the score of the overall question; all answers are in `answers` (JSON), to be read with `scorecards.questions`.
- **Daily activity** has one row per user with activity in a window and day of that window (Gong lists every day of the range for such users), with the count of calls for each activity and the call IDs behind them (`call_ids`, JSON). Days are Gong's, in the company's time zone, and stop at yesterday (UTC), since Gong refuses a range that ends after today.
- IDs are text. Gong documents some IDs in the scorecard endpoints as 64-bit numbers; if Gong sends one larger than 2^53 as a JSON number, its last digits may be lost when the answer is read.
- Left out for now: library folders and their calls, interaction stats per user, aggregated activity, user settings history, CRM objects, Engage flows, permission profiles, the audit log, data privacy and meetings.

## Tests

- `npm test`: the config has no problems, the base URL (typed any way; only Gong hosts), Basic sign-in, error texts with the request ID, the read hooks (cursor in the body or the query, Gong's 404 as an empty list, a foreign 404 as an error, a repeated cursor, empty windows), answered scorecard and activity filters, row mapping, **Test source** (signed in, refused key, a base URL that is not Gong's, a missing key), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/gongApi.js`: 150 users, 2 workspaces, 600 calls with details and 480 transcripts, 4 scorecards, 150 answered scorecards (25 by Gong AI), 6 keyword and 3 AI trackers, and 70 days of activity for 12 users, with cursor paging, Gong's 404 for empty windows and one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (3,050 rows over 10 streams), new users, a call processed late, new calls (one without a recording), new answered scorecards and new activity, and an incremental sync. Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Gong's own API reference (API v2), in the shape it documents; it was not captured from a real company.
- **Not tested against a real Gong company yet**, and not yet run in the desktop app. A run with a real company may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
