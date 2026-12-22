# Inlet source: PostgreSQL

A **PostgreSQL** source for [Rosetta Inlet](../core): reads the tables and views of a PostgreSQL database into any Inlet destination.

It has its own driver (pg, bundled in `vendor/`), so it needs no Studio connection and no other extension: the login goes in the Inlet form, and the password into Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.3.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-postgres-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → PostgreSQL**, and fill in the login.

## Settings

| Field | Default | Notes |
|---|---|---|
| Host, Port | 5432 | The server. |
| Database | postgres | The database to read. |
| User, Password | | Its user needs to read `information_schema` and the tables. The password is kept in Studio's keystore. |
| SSL | disable | `require` encrypts without checking the certificate; `verify-full` also checks it. |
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
