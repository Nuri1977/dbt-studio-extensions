# Inlet source: Airtable

An **Airtable** source for [Rosetta Inlet](../core): reads bases, tables (with their fields and views) and the records of every table through Airtable's Web API (`https://api.airtable.com/v0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-airtable-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Airtable**, and fill in the form.

## Signing in

A personal access token from airtable.com/create/tokens with the scopes `data.records:read` and `schema.bases:read` and access to the bases to read. The token is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | A token from airtable.com/create/tokens with the scopes data.records:read and schema.bases:read, and access to the bases to read. It starts with pat. Kept in Studio's keystore. |
| Bases | none | Only these bases, by ID (the app… part of a base's address), separated by commas. Empty for every base the token can see. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `bases` | `GET /meta/bases` | `id` | full refresh |
| `tables` | `GET /meta/bases/{base_id}/tables` | `id` | full refresh |
| `records` | `GET /{base_id}/{table_id}` | `id` | full refresh |

- All records of all tables land in one `records` table, with `base_id`, `table_id` and `table_name`; `fields` is the record's fields as JSON (Airtable leaves out empty fields). In dbt, `json_extract` the fields of each table.
- **Bases** limits the sync to some bases; empty reads every base the token can see.
- Every stream is full refresh: Airtable's records do not say when they last changed, unless the table has a "Last modified time" field.
- Airtable allows five requests a second per base and makes a client wait 30 seconds after a 429; Inlet waits as told.
- Rate limits (HTTP 429) are waited out and retried.

## Tests

- `npm test`: the config has no problems, row and schema mapping, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: three bases (two of them chosen in the settings), six tables and 427 records in the chosen bases, served with `pageSize` and `offset`, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (434 rows over 3 streams), new and changed data, and an incremental sync (441 rows (all full refresh)). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Airtable's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Airtable account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
