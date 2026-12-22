# Inlet source: Linear

A **Linear** source for [Rosetta Inlet](../core): reads teams, users, workflow states, labels, projects, cycles, issues and comments from Linear through Linear's GraphQL API (`https://api.linear.app/graphql`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-linear-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Linear**, and fill in the form.

## Signing in

A personal API key (Linear → **Settings** → **Security & access** → **Personal API keys** → **New API key**, with read access). It is sent as the `Authorization` header (no `Bearer`) and reads what your Linear user can see. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | A personal API key (Linear → Settings → Security & access → Personal API keys → New API key, with read access). It reads what your Linear user can see. Kept in Studio's keystore. |
| Start date | none | Issues and comments changed on or after this day (YYYY-MM-DD). Empty for all history. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `teams` | `teams` query | `id` | full refresh |
| `users` | `users` query | `id` | full refresh |
| `workflow_states` | `workflowStates` query | `id` | full refresh |
| `labels` | `issueLabels` query | `id` | full refresh |
| `projects` | `projects` query | `id` | full refresh |
| `cycles` | `cycles` query | `id` | full refresh |
| `issues` | `issues` query | `id` | `updated_at` |
| `comments` | `comments` query | `id` | `updated_at` |

- Every list is read 100 at a time with Relay paging (`first`, `after`, `pageInfo`), archived records included.
- Issues and comments are incremental by `updatedAt` (a `gte` filter, ordered by last change); the other streams are small and read in full.
- Linear can answer with an `errors` list and HTTP 200; the hook in `hooks.js` turns those into errors. Rate limits (HTTP 429, `RATELIMITED`) are waited out and retried. A key has 2,500 requests an hour.
- `labels` on an issue is a JSON list of label names; `team_ids` on a project is JSON.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 3 teams, 20 users, 15 workflow states, 8 labels, 5 projects, 6 cycles, 450 issues (five pages) and 260 comments (three pages), served from the GraphQL queries the connector sends, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (767 rows over 8 streams), new and changed data, and an incremental sync (7 issues (4 new, 2 moved to done, and the newest one again, since the filter is `gte`) and 4 comments). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Linear's own API reference, in the shape it documents; it was not captured from a real workspace.
- **Not tested against a real Linear workspace yet**, and not yet run in the desktop app. A run with a real workspace may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
