# Inlet source: Dialpad

A **Dialpad** source for [Rosetta Inlet](../core): reads the calls, users, offices, departments, call centers, numbers and contacts of a Dialpad company through the **Dialpad API v2** (`https://dialpad.com/api/v2`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Dialpad's API documentation, in the shape it documents. This source has **not been run against a real Dialpad company yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-dialpad-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Dialpad**, and fill in the form.

## Signing in

A Dialpad company admin opens **Admin settings → My company → Authentication → API keys** and adds a key. It is sent as a bearer token. **Test source** reads the company (`GET /company`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. |
| Start date | none | Read calls that started on or after this day. Empty for the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `calls` | `call_id` | `date_started` | Call logs, oldest first, 50 to a page; durations in milliseconds |
| `users` | `id` | | |
| `offices` | `id` | | |
| `departments` | `id` | | |
| `call_centers` | `id` | | |
| `numbers` | `number` | | Every number of the company and what it rings |
| `contacts` | `id` | | Shared and local contacts |

Lists are paged by cursor. Each incremental sync reads calls that started after an hour before the newest one already read, for calls that were still being logged.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
