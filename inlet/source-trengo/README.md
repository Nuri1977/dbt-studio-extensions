# Inlet source: Trengo

Reads the users, teams, channels, contacts, tickets (with the messages of each) of a [Trengo](https://trengo.com) workspace into a warehouse, through Trengo's REST API v2 (`https://app.trengo.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Trengo's API documentation, in the shape it documents. This source has **not been run against a real Trengo account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-trengo-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Trengo**, and fill in the form.

## Signing in

1. **Personal access token**: in Trengo, **Settings → Apps & integrations → Rest API → Create token**. It is sent as a bearer token and reads what your user can see.

**Test source** lists the users (`GET /users`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | Kept in Studio's keystore. A Trengo personal access token: in Trengo, Settings → Apps & integrations → Rest API → Create token. It reads what your user can see. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `users` | `id` |  |  |
| `teams` | `id` |  |  |
| `channels` | `id` |  |  |
| `contacts` | `id` |  | Profile and custom fields as JSON |
| `tickets` | `id` |  | Channel and contact from the ticket; labels as JSON |
| `messages` | `id` |  | The messages of each ticket |

Every list is read page by page through the `links.next` address Trengo gives. Trengo's times are UTC text without a zone (`2026-11-01 10:00:00`) and are written as UTC. Trengo has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
