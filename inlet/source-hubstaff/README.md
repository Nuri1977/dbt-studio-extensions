# Inlet source: Hubstaff

A **Hubstaff** source for [Rosetta Inlet](../core): reads organizations, members, users, projects, tasks, clients, teams, activities (10-minute time slots) and daily activities of a Hubstaff account through the **Hubstaff API v2** (`https://api.hubstaff.com/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with hooks in [hooks.js](hooks.js) for the sign-in and for reading activities in windows of time. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Hubstaff's API documentation, in the shape it documents. This source has **not been run against a real Hubstaff account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-hubstaff-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Hubstaff**, and fill in the form.

## Signing in

1. Sign in to the Hubstaff developer portal (developer.hubstaff.com) and open **Personal access tokens**. Make a token with the `hubstaff:read` scope and copy it.
2. A personal access token is a refresh token. Inlet exchanges it for an access token at `https://account.hubstaff.com/access_tokens` and keeps the access token until shortly before it runs out. When Hubstaff gives back a new refresh token, Inlet keeps the newest one in Studio's keystore and uses it next time, so the source keeps working; pasting a new token starts again from that one. A token not used for 90 days stops working.

**Test source** asks for your user (`GET /users/me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. |
| Organization IDs | none | Only these organizations (numbers, separated by commas). Empty for every organization of the token's user. |
| Start date | none | Read activities from this day (YYYY-MM-DD). Empty for the last 30 days. |
| Days to read again | `3` | Each incremental sync reads activities from this many days before the newest one again, for time added or edited later. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `organizations` | `GET /organizations` | `id` | Full refresh |
| `members` | `GET /organizations/{id}/members` | `organization_id`, `user_id` | Full refresh |
| `users` | `GET /organizations/{id}/members?include=users` | `id` | Full refresh |
| `projects` | `GET /organizations/{id}/projects` | `id` | Full refresh |
| `tasks` | `GET /organizations/{id}/tasks` | `id` | Full refresh |
| `clients` | `GET /organizations/{id}/clients` | `id` | Full refresh |
| `teams` | `GET /organizations/{id}/teams` | `id` | Full refresh |
| `activities` | `GET /organizations/{id}/activities` | `id` | Incremental on `starts_at` |
| `daily_activities` | `GET /organizations/{id}/activities/daily` | `id` | Incremental on `date` |

- **Paging**: lists send back the `pagination.next_page_start_id` of the last answer as `page_start_id`, 500 a page (`page_limit`), until an answer has no next page.
- **Activities** need a time range of at most 7 days (`time_slot[start]`, `time_slot[stop]`), and daily activities one of at most 31 days (`date[start]`, `date[stop]`), so both are read in windows from where the read starts (the saved cursor less **Days to read again**, or the start date, or 30 days back) to now. Each activity is one 10-minute time slot with seconds tracked and seconds of keyboard, mouse and overall activity.
- Projects and clients are asked for with `status=all` and tasks with `status=active,completed`, so archived and done ones are read too. Budgets are JSON.
- Times are timestamps with a time zone. HTTP 429 is retried with a growing wait.
- Left out for now: timesheets, time off, screenshots, URLs and app usage, invoices and payments, schedules and attendance.

## Tests

- `npm test`: the config has no problems, sign-in and settings, the windows, paging and incremental streams, **Test source** (signed in with the replaced refresh token kept, refused, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three organizations, two chosen, 26 members, 45 projects, 620 tasks, 9 clients, 4 teams and 40 days of activities for 4 users, with a refresh token replaced on each use and one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (1,824 rows over 9 streams), new data, and an incremental sync (150 activities and 16 daily activities; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Hubstaff's own API documentation (developer.hubstaff.com), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Hubstaff account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
