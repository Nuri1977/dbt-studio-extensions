# Inlet source: EmailOctopus

Reads the lists, the contacts of every list and the campaigns of an [EmailOctopus](https://emailoctopus.com) account into a warehouse, through EmailOctopus's REST API (`https://api.emailoctopus.com`, version 2).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from EmailOctopus's API documentation, in the shape it documents. This source has **not been run against a real EmailOctopus account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-emailoctopus-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → EmailOctopus**, and fill in the form.

## Signing in

1. **API key**: in EmailOctopus, **Integrations & API → API keys**. It is sent as a bearer token.

**Test source** lists one of your lists (`GET /lists`). The key is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| API key | required | Kept in Studio's keystore. Your EmailOctopus API key: in EmailOctopus, Integrations & API → API keys. It is sent as a bearer token. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `lists` | `id` |  | Subscriber counts as columns; fields and tags as JSON |
| `contacts` | `list_id`, `id` |  | Read list by list; keyed by list and contact |
| `campaigns` | `id` |  | The lists it went to as JSON in `to` |

Every stream is read whole on each sync, 100 records a page, paging after the last record; the warehouse keeps one row a record.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
