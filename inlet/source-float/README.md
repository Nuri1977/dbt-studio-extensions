# Inlet source: Float

Reads the people, projects, clients, scheduled tasks (allocations), departments, time off and accounts of a [Float](https://www.float.com) resource planning team into a warehouse, through Float's REST API (`https://api.float.com/v3`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Float's API documentation, in the shape it documents. This source has **not been run against a real Float account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-float-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Float**, and fill in the form.

## Signing in

1. **API key**: in Float, **Team Settings → Integrations → Float API**. Account owners and admins can see it; it reads the whole team.

**Test source** reads one account. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. The team's API key: in Float, Team Settings → Integrations → Float API (account owners and admins can see it). It reads the whole team. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `people` | `people_id` |  | People on the schedule, with their department and working hours |
| `projects` | `project_id` |  | Projects with their client, budget and dates |
| `clients` | `client_id` |  | Clients |
| `tasks` | `task_id` |  | Scheduled tasks (allocations) of a person on a project |
| `departments` | `department_id` |  | Departments |
| `time_off` | `timeoff_id` |  | Time off, with the people it covers as JSON |
| `accounts` | `account_id` |  | Accounts that can sign in to Float |

Every stream is read whole each sync, 200 rows a page. Float sends its times as team-local `YYYY-MM-DD HH:MM:SS`.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
