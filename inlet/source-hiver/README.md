# Inlet source: Hiver

Reads the shared inboxes of a [Hiver](https://hiverhq.com) account, with the users, tags and conversations of each, into a warehouse, through Hiver's API (`https://api2.hiverhq.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Hiver's API documentation, in the shape it documents. This source has **not been run against a real Hiver account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-hiver-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Hiver**, and fill in the form.

## Signing in

1. **API key**: a Hiver admin makes one in the Hiver admin panel (see `developer.hiverhq.com`). It is sent as a bearer token and reads the inboxes the key can see.

**Test source** lists the inboxes (`GET /inboxes`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. A Hiver API key, made by a Hiver admin in the Hiver admin panel (see developer.hiverhq.com). It reads the inboxes the key can see. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `inboxes` | `id` |  |  |
| `inbox_users` | `inbox_id`, `id` |  | The users of each inbox |
| `tags` | `inbox_id`, `id` |  | The tags of each inbox |
| `conversations` | `inbox_id`, `id` |  | The conversations of each inbox; tags as JSON |

Every list is read 100 at a time, following `pagination.next_page` until it is empty. Hiver's API reference documents the inbox and its lists but not every field of a user, tag or conversation, so some columns may stay empty. Hiver has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
