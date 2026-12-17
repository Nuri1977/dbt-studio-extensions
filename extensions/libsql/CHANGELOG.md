# Changelog

## 0.1.0

- libSQL connection, for a Turso database or a self-hosted libSQL server (`sqld`): tile, form (database URL with a "List tables" picker that also shows the server version; auth token and "Show system tables" under Advanced settings), test (`SELECT 1`), SQL Editor and Notebooks, Data tree.
- Speaks Hrana over HTTP (`/v2/pipeline`) with Node's own `http` and `https`, so it bundles no driver. `libsql://` and `wss://` URLs are reached over https.
- A run is split into statements and sent as one batch, each statement after the one before succeeded; the grid shows the last one, or the rows a last write changed. A failing statement is named.
- Results keep SQLite's storage classes, with integers past 2^53 exact (text) and blobs as hex; up to 10,000 rows, read through a LIMIT. Studio's notebook wrapper is taken off and its cap becomes the last statement's LIMIT.
- Stop drops the request; the server ends the statement and rolls it back.
- Auth token (Turso database token, or a JWT for a `sqld` with JWT keys) kept in Studio's keystore; a token pasted in the URL moves to its field.
- Data tree: databases as schemas, tables and views with columns, primary keys and foreign keys; system tables hidden unless asked for.
- No dbt profile (no dbt adapter for a libSQL server).
- Tested live on `sqld` 0.24.33, with and without a JWT key.
