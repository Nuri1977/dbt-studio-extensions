# Inlet source: Toggl Track

A **Toggl Track** source for [Rosetta Inlet](../core): reads the user, organizations, workspaces, workspace users, groups, projects, clients, tags, tasks and time entries of a Toggl Track account through the **Track API v9** and the **Reports API v3** (`https://api.track.toggl.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with one read hook in [hooks.js](hooks.js) for time entries. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Toggl's API documentation, in the shape it documents. This source has **not been run against a real Toggl Track account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-toggl-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Toggl Track**, and fill in the form.

## Signing in

Toggl takes HTTP basic auth with your **API token** as the user name and the word `api_token` as the password.

1. Open **Profile settings** in Toggl Track (track.toggl.com/profile); the API token is at the bottom of the page.
2. The token reads what its user may see. To read every member's time entries, use a **workspace admin's** token.

**Test source** asks for the current user (`GET /api/v9/me`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. |
| Start date | none | Read time entries that started on or after this day (YYYY-MM-DD). Empty for the last 365 days. |
| Workspace IDs | none | Only these workspaces (numbers, separated by commas). Empty for every workspace the token can see. |
| Days to read again | `14` | Each incremental sync reads time entries from this many days before the newest one again, for entries edited or stopped late. |
| Time entries per report page | `50` | Page size for the Reports API (1 to 1,000). |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `me` | `GET /api/v9/me` | `id` | Full refresh |
| `organizations` | `GET /api/v9/me/organizations` | `id` | Full refresh |
| `workspaces` | `GET /api/v9/me/workspaces` | `id` | Full refresh |
| `workspace_users` | `GET /api/v9/workspaces/{id}/users` | `workspace_id`, `id` | Full refresh |
| `groups` | `GET /api/v9/organizations/{org}/workspaces/{id}/groups` | `workspace_id`, `group_id` | Full refresh |
| `projects` | `GET /api/v9/workspaces/{id}/projects` | `id` | Incremental on `at` |
| `clients` | `GET /api/v9/workspaces/{id}/clients` | `id` | Full refresh |
| `tags` | `GET /api/v9/workspaces/{id}/tags` | `id` | Full refresh |
| `tasks` | `GET /api/v9/workspaces/{id}/tasks` | `id` | Incremental on `at` |
| `time_entries` | `POST /reports/api/v3/workspace/{id}/search/time_entries` | `id` | Incremental on `start` |

- **Time entries** come from the Reports API's detailed report, since `GET /api/v9/me/time_entries` gives only the token's own user and at most 1,000 entries. The report covers one workspace at a time, so each workspace is read in turn, in windows of at most a year (`start_date`, `end_date`), oldest first, paged with the `X-Next-Row-Number` header sent back as `first_row_number`. Each report row is a group of entries; every entry becomes a row with its group's user, project, task, description, tags and billable flag.
- **Projects and tasks** are asked for with `since` (seconds) on an incremental sync, which also brings deleted projects, and are paged by `page` and `per_page=200`. Clients include archived ones (`status=both`).
- Times are timestamps with a time zone. Toggl documents a task's `tracked_seconds` as milliseconds; it is kept as sent.
- Toggl counts requests per user per hour and answers HTTP 402 when the quota is used up, and 429 when requests come too fast; 429 is retried with a growing wait.
- Left out for now: summary and weekly reports, project users and groups, workspace rates and invoices, goals and approvals.

## Tests

- `npm test`: the config has no problems, sign-in, workspace IDs, incremental filters and paging, the report windows, **Test source** (signed in, refused token, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three workspaces, two of them chosen, with users, groups, 475 projects, clients, tags, tasks and 1,800 time entries over 500 days, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (2,816 rows over 10 streams), new and changed data, and an incremental sync (5 projects, 3 tasks and 76 time entries; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Toggl's own API documentation (engineering.toggl.com), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Toggl Track account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
