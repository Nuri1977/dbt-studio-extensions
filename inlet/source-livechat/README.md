# Inlet source: LiveChat

Reads the agents, groups, customers and archived chats of a [LiveChat](https://www.livechat.com) account into a warehouse, through LiveChat's v3.5 Configuration and Agent Chat APIs (`https://api.livechatinc.com/v3.5`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from LiveChat's API documentation, in the shape it documents. This source has **not been run against a real LiveChat account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-livechat-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → LiveChat**, and fill in the form.

## Signing in

1. **Account ID** and **Personal access token**: in the LiveChat Developer Console (`platform.text.com/console`), **Settings → Authorization → Personal Access Tokens**, create a token with the scopes `agents--all:ro`, `groups--all:ro`, `customers:ro` and `archives_read:ro`. Your account ID is shown beside it. They are sent as HTTP basic sign-in (account ID and token).

**Test source** lists your groups. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Account ID | required | Your LiveChat account ID: in the Developer Console (platform.text.com/console), Settings → Authorization → Personal Access Tokens shows it beside your tokens. |
| Personal access token | required | Kept in Studio's keystore. A personal access token from the same page, with the scopes agents--all:ro, groups--all:ro, customers:ro and archives_read:ro (or archives--all:ro). It reads what your agent can see. |
| Start date | none | Read chats started on or after this day (YYYY-MM-DD). Empty for the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `agents` | `id` |  | Agent IDs are their email addresses; groups as JSON |
| `groups` | `id` |  |  |
| `customers` | `id` |  | Statistics as columns; session fields as JSON |
| `archives` | `id`, `thread_id` | `thread_created_at` | One row per chat thread; the thread's events (messages, files, system messages) as JSON |

Archived chats are read oldest first from the start date, or from the last thread read less an hour, 100 a page. Agents, groups and customers are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
