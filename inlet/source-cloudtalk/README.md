# Inlet source: CloudTalk

Reads the calls, contacts and agents of a [CloudTalk](https://www.cloudtalk.io) account into a warehouse, through CloudTalk's REST API (`https://my.cloudtalk.io/api`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from CloudTalk's API documentation, in the shape it documents. This source has **not been run against a real CloudTalk account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-cloudtalk-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → CloudTalk**, and fill in the form.

## Signing in

1. **API key ID** and **API key secret**: in CloudTalk, **Account → Settings → API keys**, add a key. They are sent with basic auth.

**Test source** reads one agent (`GET /api/agents/index.json`). The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key ID | required | In CloudTalk, Account → Settings → API keys, add a key and copy its ID. |
| API key secret | required | Kept in Studio's keystore. The secret of the same API key. |
| Start date | none | Read calls started on or after this day (YYYY-MM-DD). Empty for everything. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `calls` | `id` | `started_at` | Call records, with the contact and agent of each call |
| `contacts` | `id` |  | Numbers, emails and tags as JSON |
| `agents` | `id` |  |  |

Calls are read from the start date, then only those started after the last one read, less a day, with `date_from`. Contacts and agents are read whole on each sync, 100 records a page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
