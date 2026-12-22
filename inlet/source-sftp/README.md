# Inlet source: SFTP files

An **SFTP** source for [Rosetta Inlet](../core): reads CSV, TSV, JSON lines and JSON files, gzip-compressed or not, from a folder on an SFTP server into any Inlet destination. Each group of files becomes one table.

The extension connects to the server itself, with the SSH client bundled in `vendor/ssh2.js`, so it installs without `npm install`. The password or private key is kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sftp-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SFTP files**, fill in the server, and **Test** it.

## Settings

| Field | Default | Notes |
|---|---|---|
| Host, Port | none, 22 | The SFTP server. |
| User name | none | Required. |
| Sign in with | Password | A password, or a private key (OpenSSH or PEM) with its passphrase if it has one. |
| Host key fingerprint (SHA-256) | none | Checks that the server is the one you expect. **Test** shows the server's fingerprint; paste it in to have it checked on every connection. |
| Folder | `/` | The folder that holds the files. Patterns are relative to it. |
| File groups | none | See below. |
| Rows sampled per file | 1000 | For finding each column's type. |
| Newest files sampled per group | 10 | |
| Connection timeout | 20 s | |

## File groups

Each group is one table: a **table name**, a **file pattern** and a **format**.

- Patterns are relative to the folder: `*` matches within one folder, `**` across folders, `?` one character, `{a,b}` either. For example `orders/orders_*.csv` or `exports/**/*.jsonl.gz`.
- Format `auto` goes by the extension: `.csv` and `.txt` (comma), `.tsv` (tab), `.jsonl` and `.ndjson` (one JSON object per line), `.json` (an array of objects, or one object). A `.gz` ending, or gzip content, is unzipped as it is read.
- CSV options: the delimiter, whether the first row is the header (without one, columns are `column_1`, `column_2`, …) and rows to skip before it. Quoted fields may hold the delimiter, quotes and line breaks.
- **Key columns** names the columns that identify a row, for **Incremental, latest row per key**.
- With no group, each CSV, TSV, JSON lines or JSON file directly in the folder is its own table, named after the file.

## Streams

- Columns come from the first rows of the newest files in the group. Whole numbers, decimals, true/false, dates (`2026-03-01`) and timestamps (with or without an offset) get their type; numbers with leading zeros (`007`) stay text; integers past 2^53 are kept exact. JSON nested objects and arrays stay JSON.
- Every row also has `_file_path`, `_file_modified_at` and `_file_row` (its row number in the file).
- **Incremental** goes by the files' modified times: each sync reads the files changed since the last one, whole, oldest first, and saves its place after each file, with the names of the files read at that exact time, so a file is read once even when several share a modified time. A file rewritten in place is read again in full, so pair it with key columns and **latest row per key**, or use append when files only arrive.
- A value that does not fit its column's type (`n/a` in a number column) is left empty, and the sync log says how many.
- A column that first appears after the streams were discovered is not read until they are discovered again.

## Tests

- `npm test`: listing depth, fingerprints, registration and reading through a folder in memory. The file reading itself is tested in the Inlet core (`core/tests/files.test.js`).
- `tests/live.js` (`npm run test:live` at the repository root): against a real SFTP server. Sign-in by password and by private key with a passphrase; a wrong host key and a wrong password are refused; three groups (a CSV with quoted fields and a 64-bit id, gzip JSON lines in a sub-folder, two monthly CSV files); a first sync of 2,505 rows into a DuckDB warehouse; a new file and a rewritten file read on the next sync, with dedup on the key; a sync with nothing new; and a reset. Passed on OpenSSH 9.6. Settings are in the file's header.

## Bundled code

`vendor/ssh2.js` is [ssh2](https://www.npmjs.com/package/ssh2) 1.17.0 and its dependencies, bundled by `.build/build.mjs`; see `vendor/LICENSES.md`.
