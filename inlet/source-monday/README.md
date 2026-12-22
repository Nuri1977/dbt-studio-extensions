# Inlet source: monday.com

A **monday.com** source for [Rosetta Inlet](../core): reads workspaces, users, boards, columns, groups, items and updates from monday.com through monday.com's GraphQL API (`https://api.monday.com/v2`, API version `2026-10`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-monday-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → monday.com**, and fill in the form.

## Signing in

Your personal API token (your avatar → **Developers** → **API token** → **Show**). It reads what your monday.com user can see. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Your personal API token (your avatar → Developers → API token → Show). It reads what your monday.com user can see. Kept in Studio's keystore. |
| Boards | none | Only these boards, by their number (in the board's address), separated by commas. Empty for every board you can see. |
| Archived boards | `false` | Also read archived boards and their items. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `workspaces` | `workspaces` query | `id` | full refresh |
| `users` | `users` query | `id` | full refresh |
| `boards` | `boards` query | `id` | full refresh |
| `columns` | `boards` query | `board_id, id` | full refresh |
| `groups` | `boards` query | `board_id, id` | full refresh |
| `items` | `items_page` and `next_items_page` queries | `id` | full refresh |
| `updates` | `updates` query | `id` | full refresh |

- Every request names API version `2026-10`, the current version since October 26, 2026; the `users` fields follow its new user type (`kind`, `status`).
- monday.com answers many errors with HTTP 200 and an `errors` list; the hook in `hooks.js` turns those into errors instead of empty pages. Complexity and rate limits (HTTP 429) are waited out and retried.
- Items are read per board, 500 at a time with `items_page` and `next_items_page`. monday.com has no reliable "changed since" filter for items, so every stream is a full refresh; `updated_at` says when an item last changed.
- Boards that are documents (not item boards) and deleted boards are left out; archived boards only when **Archived boards** is on. `column_values` keeps each column's id, type, text and raw value as JSON; `columns.settings` is the column's settings as JSON.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: two workspaces, 25 users, five boards (one archived, one deleted, one a document) with 8 columns, 6 groups and 1,500 items (1,200 on one board, three pages of 500), and 230 updates, served from the GraphQL queries the connector sends, and one complexity 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (1,773 rows over 7 streams), new and changed data, and an incremental sync (a full refresh with 4 new items, one renamed item and 3 new updates). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from monday.com's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real monday.com account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
