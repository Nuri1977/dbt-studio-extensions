# Changelog

## 0.1.0

- Apache Phoenix connection through the Phoenix Query Server (self-managed, or a local Docker image): tile, form with base path, HTTPS and two sign-ins (none, user and password), a schema list with the server version, test, SQL Editor and Notebooks queries with Stop, Data tree (schemas, tables and views with their columns in order, primary-key columns marked, column families; the SYSTEM tables on request).
- Talks to PQS with Avatica's JSON serialization over HTTP, written with Node's own `http` and `https`, so it bundles no driver: one Avatica connection per run with autoCommit on, the first frame of rows with the execute, then `fetch` frames of 1,000 rows up to 10,000 rows, and the statement and connection closed at the end. Needs `phoenix.queryserver.serialization=JSON` on the server; a server in protobuf mode gets a message that names the setting.
- Phoenix SQL as it is, with `UPSERT` for writes; several statements run in turn. Studio's notebook wrapper is taken off, so the cell's `ORDER BY` holds.
- Values read into grid cells: `DATE`, `TIME` and `TIMESTAMP` as text in UTC, `DECIMAL` with its scale, numbers past 2^53 and long decimals kept as text, `VARBINARY` as hex, arrays as JSON.
- Stop drops the running request and closes the statement and the connection on the server, which ends the query's scans there.
- Errors as Phoenix's message and code, without the Java exception chain; a refused sign-in, a missing sign-in, a protobuf server, a server that is not PQS, a lost statement and an HTTPS mismatch each get their own message.
- No dbt profile: there is no maintained dbt adapter for Phoenix.
- Rosetta CLI JDBC URL for Phoenix's thin driver.
- Tested live on Phoenix 5.2.1 with HBase 2.5.10 (standalone) and Phoenix Query Server 6.0.0 in Docker.
