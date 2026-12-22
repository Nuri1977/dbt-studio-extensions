# Inlet source: Mixpanel

A **Mixpanel** source for [Rosetta Inlet](../core): reads events, user profiles, cohorts and annotations of a Mixpanel project through Mixpanel's Raw Event Export API (`https://data.mixpanel.com/api/2.0/export`), Query API (`https://mixpanel.com/api/query`) and the annotations of its app API (`https://mixpanel.com/api/app`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-mixpanel-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Mixpanel**, and fill in the form.

## Signing in

A service account, which Mixpanel recommends over the older project secret:

1. In Mixpanel, open **Project settings → Service Accounts** (you need the Owner or Admin role in the project) and choose **Add Service Account**.
2. Give it a name, the **Analyst** role (the least role that may export data) and, for an organization service account, access to this project only.
3. Copy the **username** and the **secret**. Mixpanel shows the secret only once.
4. Copy the **Project ID** from **Project settings → Overview**.

The username and secret are sent as HTTP Basic, and the project ID goes with every request (`project_id`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Service account username | required | A service account of the project (Project settings → Service Accounts → Add Service Account), with the Analyst role (the least role that may export data) and access to this project. |
| Service account secret | required | Shown once, when the service account is made. Kept in Studio's keystore. |
| Project ID | required | The number in Project settings → Overview → Project ID. |
| Data residency | `us` | Where the project's data is kept: `us` (the standard servers), `eu` (EU Data Residency) or `in` (India Data Residency). |
| Start date | none | Events from this day on (YYYY-MM-DD). Empty for the last 30 days. |
| Days per export request | `7` | How many days of events one export request asks for (1 to 90). |
| Days read again | `3` | Each sync reads this many days before the last event again, for events that reach Mixpanel late (0 to 30). |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `events` | `GET /api/2.0/export` (data host) | `insert_id` | `time` |
| `profiles` | `POST /api/query/engage` | `distinct_id` | `last_seen` |
| `cohorts` | `POST /api/query/cohorts/list` | `id` | full refresh |
| `annotations` | `GET /api/app/projects/{id}/annotations` | `id` | full refresh |

- **Events** come from the Raw Event Export API, which answers with one JSON event a line; a hook (`parseExport`) reads the lines. They are read in windows of whole days (`from_date` and `to_date`, both inclusive), 7 days a request by default, and are incremental by `time`, the time the event happened. Because late events keep that time, each sync starts from the day of the newest event less **Days read again** (3 by default); the rows read again replace the old ones by key. The key is Mixpanel's `$insert_id`; an event sent without one gets a key made from its whole line. All of an event's properties are kept as JSON in `properties`; `distinct_id`, `$device_id`, `$user_id` and `mp_processing_time_ms` (as `processed_at`) also get columns.
- `from_date` and `to_date` are UTC days for projects made after 1 January 2023, and days in the project's time zone for older projects (Mixpanel's rule); for older projects `time` is then in the project's time zone too.
- **Profiles** come from the engage query, 1,000 a page, paged with `session_id` and `page`. The first sync reads every profile; later syncs ask only for profiles whose `$last_seen` is on or after a day before the newest one read (`where=properties["$last_seen"] >= datetime(...)`). A profile changed without `$last_seen` moving (a server-side update with `$ignore_time`) is picked up by a full refresh. All profile properties are kept as JSON in `properties`; Mixpanel writes profile times without a zone, in UTC.
- **Cohorts** and **annotations** are small and read in full each sync. Cohort and annotation times come without a zone and are read as UTC.
- Rate limits: the export API allows 60 requests an hour and 3 a second, and the Query API (engage, cohorts) 60 requests an hour and 5 at a time. Answers 429 are waited out and retried, but a long first sync of many windows can use up the hour; raise **Days per export request** for a long history.
- Data residency: the hosts follow **Data residency**: `data.mixpanel.com` and `mixpanel.com`, `data-eu.mixpanel.com` and `eu.mixpanel.com`, or `data-in.mixpanel.com` and `in.mixpanel.com`.
- Left out for now: group profiles (`data_group_id`), saved funnels (a legacy API in maintenance mode), revenue and other reports (they are computed from events, which this source reads whole).

## Tests

- `npm test`: the config has no problems, the JSONL hook and the UTC hook, row and schema mapping, the profile filter and paging, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 20 days of events (800, two of each day without `$insert_id`), 2,350 profiles in three pages of 1,000, 3 cohorts and 4 annotations, and one 429 on the export) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (3,157 rows over 4 streams), new and late events and profiles seen again, and an incremental sync (251 rows: 179 events (the last four days again, 3 late and 6 new), 65 profiles (those seen since a day before the newest `$last_seen`, 4 seen again and 2 new), and the cohorts and annotations in full). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Mixpanel's own API reference, in the shape it documents; it was not captured from a real project.
- **Not tested against a real Mixpanel project yet**, and not yet run in the desktop app. A run with a real project may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
