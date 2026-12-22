# Inlet source: Zoom

A **Zoom** source for [Rosetta Inlet](../core): reads users, groups, scheduled meetings and cloud recordings of a Zoom account through Zoom's API (`https://api.zoom.us/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zoom-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zoom**, and fill in the form.

## Signing in

A Server-to-Server OAuth app (Zoom App Marketplace → **Develop** → **Build app** → **Server-to-Server OAuth app**), with the scopes `user:read:list_users:admin`, `group:read:list_groups:admin`, `meeting:read:list_meetings:admin` and `cloud_recording:read:list_user_recordings:admin`, activated. Its **Account ID**, **Client ID** and **Client secret** go in the form; the source gets an access token from `zoom.us/oauth/token` (grant `account_credentials`) and a new one when it runs out. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | From a Server-to-Server OAuth app in the Zoom App Marketplace (Develop → Build app → Server-to-Server OAuth app → App credentials), with the scopes user:read:list_users:admin, group:read:list_groups:admin, meeting:read:list_meetings:admin and cloud_recording:read:list_user_recordings:admin. |
| Client ID | required | From the same app's credentials. |
| Client secret | required | From the same app's credentials. Kept in Studio's keystore. |
| Start date | none | Cloud recordings from this day on (YYYY-MM-DD). Empty for the last 180 days. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `users` | `GET /users` | `id` | full refresh |
| `groups` | `GET /groups` | `id` | full refresh |
| `meetings` | `GET /users/{id}/meetings` | `uuid` | full refresh |
| `recordings` | a hook (`readRecordings`) | `uuid` | `start_time` |

- Users are the account's active users. Meetings are each user's scheduled meetings (`type=scheduled`), read in full each sync.
- Zoom lists cloud recordings one user at a time and for at most a month per request, so the recordings stream is read by a hook in `hooks.js`: every active user, 30 days at a time from where the read starts to today. Recordings are incremental by `start_time`; with no start date the first sync reads the last 180 days.
- `recording_files` keeps each file's type, size and status as JSON (download links need the user's own access and are not fetched).
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: the token endpoint, 40 active users, 3 groups, 337 meetings (310 for one user, two pages of 300) and 30 recordings over the last 90 days, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (410 rows over 4 streams), new and changed data, and an incremental sync (3 recordings: 2 new and the newest one again (the read starts on its day)). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Zoom's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Zoom account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
