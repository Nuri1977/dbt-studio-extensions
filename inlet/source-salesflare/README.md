# Inlet source: Salesflare

Reads the accounts, contacts, opportunities, tasks, users, pipelines and tags of a [Salesflare](https://salesflare.com) team into a warehouse, through Salesflare's REST API (`https://api.salesflare.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Salesflare's API documentation, in the shape it documents. This source has **not been run against a real Salesflare account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-salesflare-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Salesflare**, and fill in the form.

## Signing in

1. **API key**: in Salesflare, **Settings → API keys**, and add a key. It reads what your user can see.

**Test source** reads your own user. The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. An API key: in Salesflare, Settings → API keys → add one. It reads what your user can see. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `accounts` | `id` |  | Companies, with custom fields as JSON |
| `contacts` | `id` |  | People, with their account |
| `opportunities` | `id` |  | Deals, with their stage, pipeline and value |
| `tasks` | `id` |  | Tasks and reminders |
| `users` | `id` |  | Users of the team |
| `pipelines` | `id` |  | Pipelines, with their stages as JSON |
| `tags` | `id` |  | Tags |

Every stream is read whole each sync, 100 rows a page.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
