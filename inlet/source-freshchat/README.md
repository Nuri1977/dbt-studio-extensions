# Inlet source: Freshchat

Reads the agents, groups, channels, users, conversations and messages of a [Freshchat](https://www.freshworks.com/live-chat-software/) account into a warehouse, through Freshchat's API v2 (`https://<your address>/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Freshchat's API documentation, in the shape it documents. This source has **not been run against a real Freshchat account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-freshchat-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Freshchat**, and fill in the form.

## Signing in

1. **API address** and **API key**: in Freshchat, **Admin → Configure → API Tokens**. The page shows the address the key is for (for example `acme.freshchat.com`) above the key. The key is sent as a bearer token.

**Test source** lists one agent (`GET /agents`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API address | required | The address your API key is for, shown above the key in Freshchat (Admin → Configure → API Tokens), for example acme.freshchat.com or api.eu.freshchat.com. |
| API key | required | Kept in Studio's keystore. An API key from the same page (Admin → Configure → API Tokens → Generate token). |
| Start date | none | Read users made on or after this day (YYYY-MM-DD), with their conversations. Empty for the last year. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `agents` | `id` |  |  |
| `groups` | `id` |  |  |
| `channels` | `id` |  |  |
| `users` | `id` | `created_time` | Read by created_time, from the start date |
| `conversations` | `id` |  | The conversations of each user made since the start date |
| `messages` | `id` |  | The messages of each conversation; message parts as JSON |

Lists are read 100 a page (messages 50) with `page` and `items_per_page`. Users are read with `created_from`: on the first sync from the start date, then from the last user read. Conversations and messages are read for every user made since the start date on each sync, since Freshchat has no list of what changed. Agents, groups and channels are read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
