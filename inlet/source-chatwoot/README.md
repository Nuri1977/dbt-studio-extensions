# Inlet source: Chatwoot

Reads the agents, teams, inboxes, contacts, conversations and the messages of each conversation of a [Chatwoot](https://www.chatwoot.com) account into a warehouse, through Chatwoot's Application API (`<your Chatwoot>/api/v1/accounts/<id>`). It works with Chatwoot Cloud and with your own server.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Chatwoot's API documentation, in the shape it documents. This source has **not been run against a real Chatwoot account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-chatwoot-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Chatwoot**, and fill in the form.

## Signing in

1. **Access token**: in Chatwoot, **Profile settings → Access token**. It is sent in the `api_access_token` header and reads what your user can see, so use an administrator for the whole account.
2. **Account ID**: the number after `/accounts/` in the address of your dashboard.
3. **Chatwoot address**: `https://app.chatwoot.com` for Chatwoot Cloud, or your own server.

**Test source** reads your profile (`GET /api/v1/profile`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Access token | required | Kept in Studio's keystore. Your access token: in Chatwoot, Profile settings → Access token. It is sent in the api_access_token header and reads what your user can see. |
| Account ID | required | The number after /accounts/ in the address of your Chatwoot dashboard. |
| Chatwoot address | `https://app.chatwoot.com` | https://app.chatwoot.com for Chatwoot Cloud, or the address of your own Chatwoot server. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `agents` | `id` |  |  |
| `teams` | `id` |  |  |
| `inboxes` | `id` |  |  |
| `contacts` | `id` |  | Custom and other attributes as JSON |
| `conversations` | `id` |  | Every status; the contact, assignee and team as IDs |
| `messages` | `id` |  | The messages of each conversation, newest batch first; message_type 0 is incoming, 1 outgoing, 2 activity |

Contacts are read 15 a page and conversations 25 a page, as Chatwoot gives them. Messages are read for every conversation, going back with `before` until none are left. The API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
