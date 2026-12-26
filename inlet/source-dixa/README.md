# Inlet source: Dixa

Reads the conversations, agents, end users, queues, teams and tags of a [Dixa](https://www.dixa.com) organization into a warehouse, through Dixa's REST API (`https://dev.dixa.io/v1`) and its exports API (`https://exports.dixa.io/v1`) for conversations.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Dixa's API documentation, in the shape it documents. This source has **not been run against a real Dixa account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-dixa-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Dixa**, and fill in the form.

## Signing in

1. **API token**: in Dixa, **Settings → Integrations → API tokens → Add API token**, for API version 1. The REST API gets it as the `Authorization` header and the exports API as `Authorization: Bearer <token>`.
2. **Start date**: conversations created on or after this day are read.

**Test source** lists one agent. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. In Dixa, Settings → Integrations → API tokens → Add API token, for the Dixa API version 1. |
| Start date | required | Conversations created on or after this day are read (YYYY-MM-DD). |
| Days per export | `7` | How many days of conversations one export request covers. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `conversations` | `id` | `created_at` | From the exports API, one request per window of days; tags as JSON, times from milliseconds |
| `agents` | `id` |  | Agents and admins, with their roles as JSON |
| `end_users` | `id` |  | Customers, with custom attributes as JSON |
| `queues` | `id` |  |  |
| `teams` | `id` |  |  |
| `tags` | `id` |  |  |

Conversations are read by creation day in windows of **Days per export** days; later syncs start one day before the newest conversation saved, so a closed conversation is read again only while its creation day is in that window. The other streams are read whole on each sync, following the API's next-page links.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
