# Inlet source: PostgreSQL

A **PostgreSQL** source for [Rosetta Inlet](../core): reads the tables and views of a PostgreSQL database into any Inlet destination.

It reads through a PostgreSQL connection you saved in dbt Studio (**Connections → Add**), so the login stays in Studio's keystore and this extension bundles no driver.

## Install

1. Install and switch on **Rosetta Inlet** (`dbt-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `dbt-studio.inlet-source-postgres-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → PostgreSQL**, and pick your saved connection.

## Settings

| Field | Default | Notes |
|---|---|---|
| Studio PostgreSQL connection | none | Required. Its user needs to read `information_schema` and the tables. |
| Schemas | every one | Only these. information_schema, pg_catalog, pg_toast are always left out. |
| Include views | on | Views are read like tables. |
| Rows per query | 10000 | Records are read in pages of this many rows. |

## Streams

- One stream per table and view, with its schemas as the namespace and the primary key from the table's `PRIMARY KEY`.
- A column named like `updated_at`, `modified_at` or `last_modified` is offered as the cursor; any column can be picked.
- Full refresh pages in primary key order (every column in order when there is no key). Incremental reads rows past the saved cursor up to the cursor's maximum at the start of the sync, in cursor order, and saves a checkpoint only for cursor values whose rows have all been read.
- Types: bigint, numeric (as text, so no digits are lost on the way), JSON and JSONB, arrays, bytea (base64), enums and other types (their text). Dates and times are read as their text, so the saved cursor compares exactly on the next sync.

## Tests

- `npm test`: type mapping and registration, no server needed.
- `tests/live.js` (`npm run test:live` at the repository root): a full sync into a DuckDB warehouse against a real server: discover, first sync, incremental with one row changed and one added, dedup on the key, overwrite and append, a sync with nothing new, and a reset. Passed on PostgreSQL 16. Settings are in the file's header.
