# Inlet source: Coda

A **Coda** source for [Rosetta Inlet](../core): reads docs, pages, tables and views, their columns, the rows of every table, formulas, controls and, if you choose, sharing permissions through the **Coda API v1** (`https://coda.io/apis/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Coda's API reference, in the shape it documents. This source has **not been run against a real Coda account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-coda-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Coda**, and fill in the form.

## Signing in

Coda's API takes a token as `Authorization: Bearer <token>`.

1. In Coda, open **Account settings → API settings → Generate API token**.
2. Best restrict it to **read** access (and, if you like, to the docs you sync). It reads the docs its owner can see.
3. Copy it at once and paste it in the form. It is kept in Studio's keystore.

**Test source** asks who the token belongs to (`GET /whoami`).

## Settings

| Field | Default | Notes |
|---|---|---|
| API token | required | Kept in Studio's keystore. |
| Doc IDs | none | Only read these docs, separated by commas. A doc's ID is the part after `_d` in its address (`coda.io/d/Roadmap_dAbCdEfGhI` is `AbCdEfGhI`). Empty for every doc the token can see. |
| Key row values by column name | off | Off: each row's `values` are keyed by column ID (`c-…`), as Coda recommends, since a rename does not change them; the `columns` stream maps IDs to names. On: keyed by column name. |
| Minutes to read again | `60` | Each incremental sync also keeps rows changed this many minutes before the saved cursor. |
| Read sharing permissions | off | Adds `permissions`. Coda answers it only for docs the token's owner may share. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `docs` | `GET /docs` | `id` | Full refresh |
| `pages` | `GET /docs/{doc}/pages`, for each doc | `doc_id`, `id` | Full refresh |
| `tables` | `GET /docs/{doc}/tables` (tables and views), for each doc | `doc_id`, `id` | Full refresh |
| `columns` | `GET /docs/{doc}/tables/{table}/columns`, for each table and view | `doc_id`, `table_id`, `id` | Full refresh |
| `rows` | `GET /docs/{doc}/tables/{table}/rows`, for each table (not views) | `doc_id`, `table_id`, `id` | Incremental on `updated_at` |
| `formulas` | `GET /docs/{doc}/formulas`, for each doc | `doc_id`, `id` | Full refresh |
| `controls` | `GET /docs/{doc}/controls`, for each doc | `doc_id`, `id` | Full refresh |
| `permissions` (if chosen) | `GET /docs/{doc}/acl/permissions`, for each doc | `doc_id`, `id` | Full refresh |

- **Paging**: `limit=100` (200 for rows), with the `nextPageToken` of each answer sent back as `pageToken`, as Coda documents. Coda says page sizes may differ by endpoint and change, so a smaller page than asked is fine.
- **Rows** are asked for with `sortBy=updatedAt` and `valueFormat=simpleWithArrays` (lists stay lists). Each row's cells are one JSON column, `values`, since every table has its own columns; `name` is the value of the table's display column. Views are left out, since their rows are the rows of a table.
- **Incremental rows**: Coda's row list has no filter by update time, so each sync reads the rows of every table and keeps only those changed since the saved cursor, less **Minutes to read again**. A row deleted in Coda stays in the warehouse.
- **Doc listing** is rate limited more tightly than other reads (4 requests per 6 seconds); every per-doc stream lists the docs again, and the 429 answers this can bring are waited out and retried.
- Times are timestamps with a time zone. Page authors, icons, doc sizes and column formats are JSON.
- Left out for now: page content, formula and control values, doc analytics, folders and Packs.

## Tests

- `npm test`: the config has no problems, the token header, error texts, the doc ID list, the optional stream, paging, per-doc and per-table paths and keys, the row options, **Test source** (signed in, a refused token, no token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 7 docs (5 chosen), their pages, 21 tables and 7 views with their columns, 4,620 rows (2,400 in the chosen docs), formulas, controls and permissions, with one 429) through the Inlet core into a DuckDB warehouse: check, a refused token, discover, a first sync (2,605 rows over 8 streams), new and changed data, and an incremental sync (3 rows; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Coda's own API reference (coda.io/developers/apis/v1), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Coda account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
