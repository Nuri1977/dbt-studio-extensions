# Inlet source: ClickUp

A **ClickUp** source for [Rosetta Inlet](../core): reads workspaces, members, spaces, folders, lists and tasks from ClickUp through ClickUp's API v2 (`https://api.clickup.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-clickup-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → ClickUp**, and fill in the form.

## Signing in

A personal API token (your avatar → **Settings** → **Apps** → **API Token**, starts with `pk_`). It reads what your ClickUp user can see. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal API token | required | From ClickUp: your avatar → Settings → Apps → API Token (starts with pk_). It reads what your ClickUp user can see. Kept in Studio's keystore. |
| Workspaces | none | Only these workspaces, by their number (the first number in a ClickUp address), separated by commas. Empty for every workspace you belong to. |
| Closed tasks | `true` | Also read tasks that are closed. |
| Start date | none | Tasks changed after this day (YYYY-MM-DD). Empty for all tasks. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `workspaces` | `GET /team` | `id` | full refresh |
| `members` | `GET /team` | `workspace_id, user_id` | full refresh |
| `spaces` | `GET /team/{id}/space` | `id` | full refresh |
| `folders` | `GET /space/{id}/folder` | `id` | full refresh |
| `lists` | `GET /folder/{id}/list` | `id` | full refresh |
| `folderless_lists` | `GET /space/{id}/list` | `id` | full refresh |
| `tasks` | `GET /team/{id}/task` | `id` | `date_updated` |

- Tasks are read per workspace through **Get Filtered Team Tasks**, 100 to a page, ordered by last change, with subtasks, and incremental by `date_updated` (`date_updated_gt`). Closed tasks are read unless **Closed tasks** is off.
- Archived spaces, folders and lists are left out. Lists inside folders are `lists`; lists directly in a space are `folderless_lists`.
- ClickUp gives times as Unix milliseconds; they are stored as timestamps. `assignee_ids`, `tags` and `custom_fields` are JSON.
- Time tracking entries are not read in this version. Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: two workspaces, 11 members, four spaces (one archived), 4 folders, 6 lists in folders, 2 lists outside them and 300 tasks (260 over three pages), and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (328 rows over 7 streams), new and changed data, and an incremental sync (5 tasks: 3 new and 2 closed). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from ClickUp's own API reference, in the shape it documents; it was not captured from a real workspace.
- **Not tested against a real ClickUp workspace yet**, and not yet run in the desktop app. A run with a real workspace may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
