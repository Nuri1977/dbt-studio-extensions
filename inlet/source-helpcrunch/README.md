# Inlet source: HelpCrunch

Reads the customers, chats (with the messages of each), departments and agents of a [HelpCrunch](https://helpcrunch.com) organization into a warehouse, through HelpCrunch's REST API v1 (`https://api.helpcrunch.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from HelpCrunch's API documentation, in the shape it documents. This source has **not been run against a real HelpCrunch account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-helpcrunch-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → HelpCrunch**, and fill in the form.

## Signing in

1. **API key**: in HelpCrunch, **Settings → Developers → Public API → Generate new key**. It is sent as a bearer token.

**Test source** lists the departments (`GET /departments`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A HelpCrunch REST API key: in HelpCrunch, Settings → Developers → Public API → Generate new key. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `customers` | `id` |  | Tags and custom data as JSON |
| `chats` | `id` |  | Customer, agent and department ids from the chat |
| `messages` | `chat_id`, `id` |  | The messages of each chat |
| `departments` | `id` |  |  |
| `agents` | `id` |  |  |

Lists are read 100 at a time with `offset` and `limit` until `meta.total` is reached. Column names keep HelpCrunch's camel case in snake case (`created_at`, `last_seen`). HelpCrunch has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
