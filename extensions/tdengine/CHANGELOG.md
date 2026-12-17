# Changelog

## 0.1.0

- TDengine 3.x connection: tile, form (host, REST port 6041, HTTPS with an option to trust a self-signed certificate, user and password or a cloud token, database with a "List databases" picker, an option to show subtables), test, SQL Editor and Notebooks, Data tree.
- Talks to taosAdapter's REST API (`POST /rest/sql[/<database>]`) with Node's own `http` and `https`, so it bundles no driver and needs no native client library.
- Queries are TDengine SQL, sent as typed; several statements separated by `;` run one by one and the last result is shown; `USE <database>;` picks the database of the statements after it.
- Results: TDengine's column types (with lengths), timestamps as ISO text, 64-bit integers exact (text outside JavaScript's safe range), binary as hex text, JSON tags as JSON text. Up to 10,000 rows; a `SELECT` without a `LIMIT` gets one, and Studio's notebook row cap becomes that `LIMIT`.
- Stop answers "Query cancelled" at once and drops the HTTP request, then finds the query by its request id in `SHOW QUERIES` and ends it with `KILL QUERY '<kill_id>'`.
- Data tree: databases as schemas, super tables (columns, then tags typed `... (tag)`) and normal tables from `DESCRIBE`, the time key and composite key marked, subtables as views when asked for. The Data tree menu's SQL runs as written.
- Clear errors for a wrong password, a missing database, a closed port, the native port instead of the REST port, a TLS mismatch and graph queries typed by habit.
- No dbt profile (no maintained dbt adapter for TDengine) and no Rosetta JDBC URL.
- Tested live on TDengine 3.3.6.13 in Docker: 13 of 13 checks pass.
