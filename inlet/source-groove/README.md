# Inlet source: Groove

Reads the tickets (with the messages of each), customers, agents, groups and mailboxes of a [Groove](https://www.groovehq.com) account into a warehouse, through Groove's REST API v1 (`https://api.groovehq.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Groove's API documentation, in the shape it documents. This source has **not been run against a real Groove account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-groove-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Groove**, and fill in the form.

## Signing in

1. **API token**: in Groove, **Settings → Company → API**. It is sent as a bearer token.

**Test source** lists the mailboxes (`GET /mailboxes`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. A Groove API token: in Groove, Settings → Company → API (the private token there). |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `tickets` | `number` |  | Customer and mailbox as API links |
| `messages` | `id` |  | The messages of each ticket; the id is taken from the message link |
| `customers` | `email` |  | Keyed by email, as Groove keys them |
| `agents` | `email` |  |  |
| `groups` | `id` |  |  |
| `mailboxes` | `id` |  |  |

Tickets, messages and customers are read 50 a page until `meta.pagination.next_page` is empty. Groove now also has a GraphQL API; this source uses the REST API v1, which Groove still documents. Groove has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
