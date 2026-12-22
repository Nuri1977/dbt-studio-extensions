# Inlet source: Asana

An **Asana** source for [Rosetta Inlet](../core): reads workspaces, users, teams, projects, sections, tasks and tags through Asana's API (`https://app.asana.com/api/1.0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-asana-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Asana**, and fill in the form.

## Signing in

A personal access token (app.asana.com/0/my-apps → **Create new token**). The sync reads what your Asana user can see. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | From the Asana developer console (app.asana.com/0/my-apps → Create new token). It reads what your Asana user can see. Kept in Studio's keystore. |
| Workspaces | none | Only these workspaces, by their number (gid), separated by commas. Empty for every workspace you belong to. |
| Start date | none | Tasks changed on or after this day (YYYY-MM-DD). Empty for all tasks. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `workspaces` | `GET /workspaces` | `gid` | full refresh |
| `users` | `GET /users` | `workspace_gid, gid` | full refresh |
| `teams` | `GET /organizations/{gid}/teams` | `gid` | full refresh |
| `projects` | `GET /projects` | `gid` | full refresh |
| `sections` | `GET /projects/{gid}/sections` | `gid` | full refresh |
| `tasks` | `GET /tasks` | `project_gid, gid` | `modified_at` |
| `tags` | `GET /workspaces/{gid}/tags` | `gid` | full refresh |

- Each request names the fields it reads (`opt_fields`): Asana answers with a few fields only otherwise.
- Tasks are read per project, by `modified_since`; the key is the project and the task, so a task in two projects has a row in each. Teams exist only in organizations.
- `section` is the task's section in that project; `tags` and `custom_fields` are JSON.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: two workspaces (one an organization), 18 users, 3 teams, 6 projects, 18 sections, 315 tasks and 10 tags, served with compact records unless `opt_fields` asks, `limit` and `offset`, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (372 rows over 7 streams), new and changed data, and an incremental sync (65 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Asana's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Asana account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
