# Inlet source: Oracle

An **Oracle Database** source for [Rosetta Inlet](../core): reads the tables and views of the schemas an Oracle user can see into any Inlet destination.

It reads through an Oracle connection saved in dbt Studio (**Connections → Add**), so the login stays in Studio's keystore and this extension bundles no driver.

## Install

1. Install and switch on **Rosetta Inlet** (`dbt-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `dbt-studio.inlet-source-oracle-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Oracle**, and pick your saved connection.

## Settings

| Field | Default | Notes |
|---|---|---|
| Studio Oracle connection | none | Required. Its user reads `ALL_TAB_COLUMNS` and `ALL_OBJECTS`, so it sees the tables it has been granted. |
| Schemas | every one | Only these (Oracle users). SYS, SYSTEM and the other accounts Oracle installs are always left out. |
| Include views | on | Views are read like tables. |
| Rows per query | 10000 | Records are read in pages of this many rows (`OFFSET … FETCH NEXT`, Oracle 12c and later). |

## Streams

- One stream per table and view, with its schema as the namespace and the primary key from the table's primary key constraint.
- A column named like `UPDATED_AT`, `MODIFIED_AT` or `LAST_MODIFIED` is offered as the cursor; any column can be picked.
- Full refresh pages in primary key order. Incremental reads rows past the saved cursor up to the cursor's maximum at the start of the sync, and saves a checkpoint only for cursor values whose rows have all been read.
- Types: NUMBER is read as text, so no digit is lost (a whole number when its scale is 0); DATE holds a time in Oracle, so it arrives as a timestamp; TIMESTAMP WITH TIME ZONE is read in UTC; JSON as JSON; RAW as hex. BLOB, LONG RAW and BFILE columns are listed but read as empty.

## Tests

- `npm test`: type mapping and registration, no server needed.
- `tests/live.js` (`npm run test:live` at the repository root): a full sync into a DuckDB warehouse against a real server: discover, first sync, incremental with one row changed and one added, dedup on the key, overwrite and append, a sync with nothing new, and a reset. Passed on Oracle Database 23ai Free. Settings are in the file's header.
