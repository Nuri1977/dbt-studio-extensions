# Inlet source: Todoist

A **Todoist** source for [Rosetta Inlet](../core): reads projects, archived projects, collaborators, sections, active tasks, completed tasks, labels, project comments and, if you choose, task comments and the activity log of a Todoist account through Todoist's **unified API v1** (`https://api.todoist.com/api/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Todoist's API reference, in the shape it documents. This source has **not been run against a real Todoist account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-todoist-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Todoist**, and fill in the form.

## Signing in

Todoist's API takes a token as `Authorization: Bearer <token>`.

1. In Todoist, open **Settings → Integrations → Developer** and copy the **API token**. It reads everything your account can see, including shared projects.
2. Paste it in the form. It is kept in Studio's keystore.

**Test source** asks for the user (`GET /api/v1/user`) and says whose account the token is.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. |
| Start date | none | Read completed tasks (and activity log events) from this day (YYYY-MM-DD). Empty for the last 365 days. The other streams are always read whole. |
| Minutes to read again | `60` | Each incremental sync also reads completed tasks and activity log events from this many minutes before the saved cursor. |
| Read task comments | off | Adds `task_comments`. Todoist lists comments one task at a time, so this sends one request for every active task. |
| Read the activity log | off | Adds `activities`. How far back Todoist keeps it depends on your plan. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `user` | `GET /user` | `id` | Full refresh |
| `projects` | `GET /projects` | `id` | Full refresh |
| `archived_projects` | `GET /projects/archived` | `id` | Full refresh |
| `collaborators` | `GET /projects/{id}/collaborators`, for each shared project | `project_id`, `id` | Full refresh |
| `sections` | `GET /sections` | `id` | Full refresh |
| `tasks` | `GET /tasks` (active tasks) | `id` | Full refresh |
| `completed_tasks` | `GET /tasks/completed/by_completion_date` | `id` | Incremental on `completed_at` |
| `labels` | `GET /labels` (personal labels) | `id` | Full refresh |
| `project_comments` | `GET /comments?project_id=`, for each project | `id` | Full refresh |
| `task_comments` (if chosen) | `GET /comments?task_id=`, for each active task | `id` | Full refresh |
| `activities` (if chosen) | `GET /activities` | `object_type`, `object_id`, `event_type`, `event_date` | Incremental on `event_date` |

- **Paging**: every list 200 a page (Todoist's most), with the `next_cursor` of each answer sent back as `cursor`. Completed tasks answer `{ items, next_cursor }` and leave `next_cursor` out on the last page; the other lists answer `{ results, next_cursor }`.
- **Completed tasks** are read by completion date in 30-day windows (`since` inclusive, `until` exclusive; Todoist allows up to 3 months a request) from the saved cursor less **Minutes to read again** (or the start date, or 365 days back) to the time the sync started. A recurring task shows up only once it is completed for good, as Todoist documents.
- **Tasks** are the active ones; completed ones are in `completed_tasks`. The due date, its text and whether it repeats are columns (`due_date`, `due_string`, `due_is_recurring`), and the whole `due`, `deadline` and `duration` objects are kept as JSON. Labels are a JSON list of names.
- **Activity log** events can come without an `id`, so they are keyed by object, event type and time. `extra_data` (JSON) holds what Todoist records about the change.
- Times are timestamps with a time zone.
- Rate limits (HTTP 429) are retried with Todoist's `Retry-After`.
- Left out for now: filters, reminders, folders and workspaces, shared label names, productivity stats, backups and uploads.

## Tests

- `npm test`: the config has no problems, the token header, error texts, the history start, the optional streams, paging, completed task windows, the activity log's key, the per-project and per-task streams, **Test source** (signed in, a refused token, no token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 12 projects (3 shared), 4 archived projects, 40 sections, 450 active tasks, 600 completed tasks over 200 days, 15 labels, comments on projects and tasks, 480 activity log events, with one 429) through the Inlet core into a DuckDB warehouse: check, a refused token, discover, a first sync (1,716 rows over 11 streams), new and changed data, and an incremental sync (4 completed tasks and 5 activity log events; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Todoist's own API reference (developer.todoist.com/api/v1), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Todoist account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
