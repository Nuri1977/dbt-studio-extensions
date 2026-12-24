# Inlet source: Clockify

A **Clockify** source for [Rosetta Inlet](../core): reads the user, workspaces, users, user groups, clients, projects, tasks, tags and time entries of a Clockify account through the **Clockify API v1** (`https://api.clockify.me/api/v1`, or a regional server).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Clockify's API documentation, in the shape it documents. This source has **not been run against a real Clockify account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-clockify-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Clockify**, and fill in the form.

## Signing in

1. In Clockify, open **Profile settings → Preferences → Advanced** and make an API key (**Manage API keys**). It is sent as the `X-Api-Key` header and reads what its user can see; a workspace admin's key reads every user's time entries.
2. Pick the **data region** of your workspace: `global` (`api.clockify.me`) unless you chose a region when you made the workspace (`euc1`, `use2`, `euw2`, `apse2`). A key works only with its own region.

**Test source** asks for your user (`GET /user`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Data region | `global` | `global`, `euc1`, `use2`, `euw2` or `apse2`. |
| Workspace IDs | none | Only these workspaces (IDs separated by commas). Empty for every workspace of the key's user. |
| Start date | none | Read time entries that started on or after this day. Empty for the last 365 days. |
| Days to read again | `7` | Each incremental sync reads time entries that started this many days before the newest one again, for entries edited or stopped later. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `user` | `GET /user` | `id` | Full refresh |
| `workspaces` | `GET /workspaces` | `id` | Full refresh |
| `users` | `GET /workspaces/{id}/users` | `workspace_id`, `id` | Full refresh |
| `user_groups` | `GET /workspaces/{id}/user-groups` | `id` | Full refresh |
| `clients` | `GET /workspaces/{id}/clients` | `id` | Full refresh |
| `projects` | `GET /workspaces/{id}/projects` | `id` | Full refresh |
| `tasks` | `GET /workspaces/{id}/projects/{id}/tasks` | `id` | Full refresh |
| `tags` | `GET /workspaces/{id}/tags` | `id` | Full refresh |
| `time_entries` | `GET /workspaces/{id}/user/{userId}/time-entries` | `id` | Incremental on `start` |

- **Paging**: lists by `page` (from 1) and `page-size=200`, until a short page.
- **Time entries** are listed per user (every user of the workspace who is not deleted), with `start` (a UTC time in whole seconds) from the saved cursor less **Days to read again**, or the start date, or 365 days back. A running timer has no `end` and no `duration` yet; it is read again on the next sync.
- Rates come in cents (`hourlyRate.amount`) and are written in the currency's major unit, with the currency. Durations stay ISO 8601 text (`PT1H30M`), as Clockify sends them. Estimates, budgets and memberships are JSON.
- Times are timestamps with a time zone. Clockify limits requests per second per workspace; HTTP 429 is retried with a growing wait.
- Left out for now: the Reports API (summary and detailed reports), custom fields' definitions, holidays and time off, expenses, invoices and approvals.

## Tests

- `npm test`: the config has no problems, sign-in and regions, paging, the time entry filter, money and nested fields, **Test source** (signed in, refused key, bad settings), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three workspaces, two chosen, 8 users, 3 groups, 12 clients, 230 projects, 92 tasks, 15 tags and 600 time entries for each of six users on the EU server, with one 429) through the Inlet core into a DuckDB warehouse: check, refused key, discover, a first sync (2,763 rows over 9 streams), new data, and an incremental sync (88 time entries; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Clockify's own API documentation (docs.clockify.me), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Clockify account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
