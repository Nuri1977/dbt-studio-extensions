# Inlet source: YouTrack

A **YouTrack** source for [Rosetta Inlet](../core): reads the issues, projects, users, work items and tags of a YouTrack instance through the **YouTrack REST API** (`<your address>/api`), on YouTrack Cloud or YouTrack Server.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from YouTrack's API documentation, in the shape it documents. This source has **not been run against a real YouTrack account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-youtrack-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → YouTrack**, and fill in the form.

## Signing in

1. **YouTrack address**: such as `https://acme.youtrack.cloud`, or `https://example.com/youtrack` for YouTrack Server.
2. **Permanent token** (`perm:…`): your profile → **Account Security → Tokens → New token**, with the YouTrack scope. It is sent as a Bearer token.

**Test source** reads your own user (`GET /api/users/me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| YouTrack address | required | The address you open YouTrack at, such as https://acme.youtrack.cloud, or https://example.com/youtrack for YouTrack Server. |
| Permanent token | required | Kept in Studio's keystore. A permanent token (perm:…): your profile → Account Security → Tokens → New token, with the YouTrack scope. |
| Start date | none | Read issues updated on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `issues` | `id` | `updated_at` | Custom fields as JSON; tags as a list of names |
| `projects` | `id` |  | Archived projects too |
| `users` | `id` |  |  |
| `work_items` | `id` |  | Spent time in minutes |
| `tags` | `id` |  |  |

YouTrack only returns the fields it is asked for, so each list names its fields. Lists are read 100 to a page. Issues are found with a search query (`updated: <day> .. Today sort by: updated asc`), which works by day, so an incremental sync reads again from the day before the newest update it has read.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
