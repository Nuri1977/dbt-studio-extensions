# Inlet source: Aircall

An **Aircall** source for [Rosetta Inlet](../core): reads the calls, users, numbers, teams, contacts and tags of an Aircall account through the **Aircall API v1** (`https://api.aircall.io/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Aircall's API documentation, in the shape it documents. This source has **not been run against a real Aircall account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-aircall-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Aircall**, and fill in the form.

## Signing in

An Aircall admin opens **Integrations & API → API keys** and adds an API key. Copy the **API ID** and the **API token** (shown only once). They are sent with HTTP Basic. **Test source** reads the company (`GET /company`). The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API ID | required | |
| API token | required | Kept in Studio's keystore. |
| Start date | none | Read calls that started on or after this day. Empty for the last 90 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `calls` | `id` | `started_at` | Read a week at a time, oldest first; recording and voicemail links, tag names, team IDs |
| `users` | `id` | | |
| `numbers` | `id` | | |
| `teams` | `id` | | With member IDs |
| `contacts` | `id` | | Shared contacts |
| `tags` | `id` | | |

Aircall lists at most 50 records to a page and 10,000 for one query, so calls are read in windows of a week. Each incremental sync reads calls from an hour before the newest one already read, for calls that were still being logged.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
