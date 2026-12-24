# Inlet source: PostHog

A **PostHog** source for [Rosetta Inlet](../core): reads persons, cohorts, feature flags, insights, dashboards, annotations, experiments, surveys, actions, event definitions and events of a PostHog project through **PostHog's private API** (`/api/projects/<project ID>/...` on US Cloud, EU Cloud or your own PostHog).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with two small hooks in [hooks.js](hooks.js) for the HogQL query that reads events. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from PostHog's API docs, in the shape they document. This source has **not been run against a real PostHog project yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-posthog-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → PostHog**, and fill in the form.

## Signing in

PostHog's private API takes a **personal API key** as a Bearer token.

1. In PostHog, open your avatar → **Settings → Personal API keys → Create personal API key**.
2. Give it access to the project you want to read, and **read** on these scopes: `project`, `person`, `cohort`, `feature_flag`, `insight`, `dashboard`, `annotation`, `experiment`, `survey`, `action`, `event_definition` and `query` (the last one for events). Leave out what you do not sync.
3. Copy the key (it starts `phx_`); PostHog shows it only once.
4. The **project ID** is the number in the project's address (`/project/12345`), or **Project settings → Project ID**.

**Test source** asks for the project (`GET /api/projects/<project ID>/`), which checks the key, the project and the PostHog cloud. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| PostHog cloud | `us` | `us` (us.posthog.com), `eu` (eu.posthog.com) or `custom` for a self-hosted PostHog. |
| Self-hosted address | none | Only for `custom`: the address you open PostHog at, like `https://posthog.example.com`. |
| Personal API key | required | Kept in Studio's keystore. |
| Project ID | required | A number. |
| Start date | none | Read events from this day (YYYY-MM-DD). Empty for the last 30 days. The other streams are always read whole. |
| Read events | on | Switch off to read only the other streams. |
| Only these events | none | Event names, separated by commas (`$pageview, signed_up`). Empty for all. |
| Days per query | `1` | Events are read in windows of this many days. Make it smaller if PostHog says a query took too long. |
| Minutes to read again | `60` | Each incremental sync also reads events from this many minutes before the saved cursor, since events can reach PostHog late. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `persons` | `GET /api/projects/:id/persons/` | `id` (the person's UUID) | Full refresh |
| `cohorts` | `GET /api/projects/:id/cohorts/` | `id` | Full refresh |
| `feature_flags` | `GET /api/projects/:id/feature_flags/` | `id` | Full refresh |
| `insights` | `GET /api/projects/:id/insights/?saved=true` | `id` | Full refresh |
| `dashboards` | `GET /api/projects/:id/dashboards/` | `id` | Full refresh |
| `annotations` | `GET /api/projects/:id/annotations/` | `id` | Full refresh |
| `experiments` | `GET /api/projects/:id/experiments/` | `id` | Full refresh |
| `surveys` | `GET /api/projects/:id/surveys/` | `id` | Full refresh |
| `actions` | `GET /api/projects/:id/actions/` | `id` | Full refresh |
| `event_definitions` | `GET /api/projects/:id/event_definitions/` | `id` | Full refresh |
| `events` (if chosen) | `POST /api/projects/:id/query/` (HogQL) | `uuid` | Incremental on `timestamp` |

- **Lists** are read 100 at a time, following the `next` link in each answer.
- **Events** are read with a HogQL query (`kind: HogQLQuery`) per window of **Days per query**, from the saved cursor less **Minutes to read again** (or the start date, or 30 days back) to the time the sync started, oldest first. PostHog's docs refuse `OFFSET` for personal API keys and ask for keyset paging on `timestamp`, so each window is read 10,000 rows at a time, the next page starting at the last row's second; rows read twice where pages meet are kept once. Times go into the query as seconds since 1970 (`toDateTime(n)`), the same instant in any project time zone. If more than 10,000 events share one second, the sync stops with an error rather than skip events.
- Event columns: `uuid`, `event`, `timestamp`, `distinct_id`, `person_id`, `session_id`, `current_url`, `lib` (from `$session_id`, `$current_url`, `$lib`), `elements_chain`, and every property in `properties` (JSON).
- PostHog says its query endpoint is not meant for bulk exports of all events and may limit export-like queries; for very large projects, its batch exports are the better way to move every event. Switch **Read events** off, narrow **Only these events**, or keep the start date recent if PostHog limits the queries. Its query limits: 2,400 queries an hour, 240 a minute, 3 at once, 10 seconds each.
- Filters, queries, release conditions, survey questions, experiment metrics and the like are JSON. `created_by` becomes `created_by_id` and `created_by_email`.
- Rate limits (HTTP 429) are retried with PostHog's `Retry-After`.
- Left out for now: session recordings, group types and groups, property definitions, survey responses (they are events: `survey sent`), data warehouse tables, persons' cohort memberships.

## Tests

- `npm test`: the config has no problems, the host per PostHog cloud, settings problems, the key, error text, the events choice, window and look-back settings, the HogQL query (window bounds, keyset paging, quoted event names, no `OFFSET`), turning HogQL rows into records, **Test source** (signed in, wrong key, unknown project), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 450 persons, 12 cohorts, 140 feature flags, 230 insights, 25 dashboards, 60 annotations, 8 experiments, 6 surveys, 30 actions, 45 event definitions and 23,040 events over 4 days, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (24,046 rows over 11 streams), new and changed data, and an incremental sync (46 events; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from PostHog's own API docs, in the shape they document; it was not captured from a real project.
- **Not tested against a real PostHog project yet**, and not yet run in the desktop app. The least certain parts are the shape of HogQL answers (`columns` and `results`) and how PostHog treats the event query on a busy project. See [TESTING.md](../../TESTING.md) to test it.
