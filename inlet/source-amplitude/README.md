# Inlet source: Amplitude

An **Amplitude** source for [Rosetta Inlet](../core): reads events, event types, annotations, cohorts and daily active users, new users and session length of an Amplitude project through Amplitude's Export API (`https://amplitude.com/api/2/export`), Dashboard REST API (`/api/2`), Chart Annotations API (`/api/3/annotations`) and Behavioral Cohorts API (`/api/3/cohorts`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with some code in [hooks.js](hooks.js) for what a config cannot say: reading the Export API's zip archives. It talks to the API with Node's own `fetch` and unpacks the archives with Node's own `zlib`, so it bundles no client or zip library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-amplitude-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Amplitude**, and fill in the form.

## Signing in

The project's API key and a secret key:

1. In Amplitude, open **Organization settings → API Keys** (you need the Manager or Admin role).
2. Pick the project. Copy its **API key**, or choose **Generate API Key** to make one just for Inlet.
3. Choose **Generate Secret Key** and copy it. Amplitude shows a secret key only once and keeps no copy.
4. If the project's data is in Amplitude's EU data center, set **Data region** to `eu`.

The keys are sent as HTTP Basic (API key as the username, secret key as the password). Amplitude's keys are not scoped: a secret key can use every API of its project, so make one for Inlet alone, which can be deleted without touching anything else. The secret key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | The project's API key: in Amplitude, Organization settings → API Keys → pick the project (Generate API Key makes a new one). |
| Secret key | required | A secret key of the same project, on the same page (Generate Secret Key). Amplitude shows it only once; only managers and admins can make one. Kept in Studio's keystore. |
| Data region | `standard` | Where the project's data is kept: `standard` (amplitude.com) or `eu` (EU data center, analytics.eu.amplitude.com). |
| Start date | none | Events uploaded and daily figures from this day on (YYYY-MM-DD, UTC). Empty for the last 30 days. |
| Hours per export request | `24` | How many hours of events one export request asks for (1 to 720). Amplitude refuses an export over 6 GB, so lower this for a very busy project. |
| Read cohorts | `false` | Also read the project's cohorts. The Behavioral Cohorts API is an add-on of the Growth and Enterprise plans. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `events` | `GET /api/2/export` (a hook, `readEvents`) | `uuid` | `server_upload_time` |
| `event_types` | `GET /api/2/events/list` | `event_type` | full refresh |
| `annotations` | `GET /api/3/annotations` | `id` | full refresh |
| `cohorts` | `GET /api/3/cohorts` (only with **Read cohorts**) | `id` | full refresh |
| `active_users` | `GET /api/2/users?m=active&i=1` | `date` | `date` |
| `new_users` | `GET /api/2/users?m=new&i=1` | `date` | `date` |
| `average_session_length` | `GET /api/2/sessions/average` | `date` | `date` |

- **Events** come from the Export API, which answers with a zip archive of gzipped files, each one JSON event a line (an hour can be in more than one file), or 404 when the hours asked for have no data. The core reads answers as text, so a hook (`readEvents`) sends this request itself, with the same sign-in, retrying 429 and 5xx answers, and unpacks the archive with Node's `zlib` (stored and deflated entries, data descriptors and zip64 sizes).
- Events are read in windows of whole hours (`start` and `end` as `YYYYMMDDTHH`, both inclusive, UTC), 24 hours a request by default, and are incremental by **`server_upload_time`**, because that is what the Export API picks events by (not `event_time`). An event that happened days ago but reached Amplitude late has a new upload time, so it is read by the next sync without reading old days again. Amplitude makes uploaded data exportable within two hours, so a sync reads only up to the last whole hour that ended more than two hours ago; each sync starts again at the hour of the newest upload it read (those rows replace the old ones by key).
- Each event keeps Amplitude's own fields as columns, and `event_properties`, `user_properties`, `group_properties`, `groups` and `data` as JSON. Amplitude writes some times without a zone (`user_creation_time`, and export times in practice); they are read as UTC.
- **Active users**, **new users** and **average session length** are Amplitude's daily figures (one row a day, `i=1`), incremental by `date` with three days read again, because today's and recent days' figures still change. They follow the project's time zone setting in Amplitude.
- **Event types** (visible event types with this week's totals), **annotations** and **cohorts** (size, owners and definition; members are not downloaded) are read in full each sync.
- Rate limits: the Export API allows 4 requests at a time and 360 an hour; the Dashboard REST API 5 at a time and a cost budget per hour (a query costs its days, at least 10). Answers 429 are waited out and retried.
- Data residency: **Data region** `eu` sends every request to `analytics.eu.amplitude.com`.
- Left out for now: cohort members (the cohort download API counts against a monthly limit), user lookups and saved charts. A single hour of events over 6 GB cannot be read through the Export API (Amplitude points to its Amazon S3 export for that). A whole window's archive is held in memory while it is read, so lower **Hours per export request** for a very busy project.

## Tests

- `npm test`: the config has no problems, the zip reader (stored and deflated entries, data descriptors, folders), gzipped files of one event a line, the export request's hours and its 404 and 403 answers, the hour windows, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 60 hours of events (1,002, a file or two per hour, every ninth one uploaded three days after it happened) answered as zip archives, hours without data answered 404, 6 event types, 3 annotations, 2 cohorts and five days of daily figures, and one 429 on the export) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,028 rows over 7 streams), newly uploaded events and changed figures, and an incremental sync (118 rows: 94 events (the hour of the newest upload again, 72 new and 5 that happened two days before they were uploaded), 7 event types, 3 annotations, 2 cohorts and four days of each daily figure). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Amplitude's own API reference, in the shape it documents; it was not captured from a real project.
- **Not tested against a real Amplitude project yet**, and not yet run in the desktop app. A run with a real project may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
