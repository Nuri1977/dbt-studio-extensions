# Inlet source: Notion

A **Notion** source for [Rosetta Inlet](../core): reads users, pages and data sources (the tables inside Notion databases) through Notion's API (`https://api.notion.com/v1`, version `2026-03-11`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for what a config cannot say. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-notion-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Notion**, and fill in the form.

## Signing in

The secret of an internal integration (notion.so/profile/integrations) with **Read content** and **Read user information including email addresses**. The integration only sees the pages and databases shared with it: open each top page or database, **••• → Connections**, and add the integration. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Integration secret | required | The secret of an internal integration (notion.so/profile/integrations), with Read content and Read user information. Share the pages and databases to read with the integration (••• → Connections). Kept in Studio's keystore. |
| Start date | none | Pages and data sources edited on or after this day (YYYY-MM-DD). Empty for all of them. |
| API version | `2026-03-11` | Sent as Notion-Version. Version 2026-12-01 returns only the title of each page in search results, so this connector stays on 2026-03-11. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `users` | `GET /users` | `id` | full refresh |
| `pages` | `POST /search` | `id` | `last_edited_time` |
| `data_sources` | `POST /search` | `id` | `last_edited_time` |

- Pages and data sources come from Notion's search, newest edit first; an incremental sync stops at the first page older than the saved cursor.
- `pages.properties` keeps every property of a page as Notion returns it (JSON); `title` is the text of whichever property is the title. `parent_type` and `parent_id` say where the page lives (a data source, another page or the workspace).
- The connector stays on version 2026-03-11: in version 2026-12-01 search returns only the title of each page unless every property is named.
- Notion's search takes its cursor in the request body and refuses an empty one, so a small hook (`hooks.js`) builds the body; another turns rich text into plain text.
- Blocks (the content inside a page) and comments are not read yet.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 40 users, 450 pages and 12 data sources, served by `GET /v1/users` and `POST /v1/search` with the cursor in the body (an empty cursor is refused, as Notion does), and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (502 rows over 3 streams), new and changed data, and an incremental sync (52 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Notion's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Notion account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
