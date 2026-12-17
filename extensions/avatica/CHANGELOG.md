# Changelog

## 0.1.0

- Apache Calcite Avatica connection for any database behind an Avatica server: tile, form with base path, JSON or Protobuf serialization, HTTPS, database user and password, and an optional HTTP sign-in (Basic or Digest), a schema list with the database's product and version, test, SQL Editor and Notebooks queries with Stop, Data tree (schemas, tables and views with their columns in order; system schemas on request; one schema when set).
- Talks Avatica over HTTP with Node's own `http` and `https` and a small built-in Protobuf codec, so it bundles no driver: one Avatica connection per run with autoCommit on, the first frame of rows with the execute, then `fetch` frames of 1,000 rows up to 10,000 rows, and the statement and connection closed at the end.
- Test Connection reads `databaseProperties`, so it runs no SQL and works whatever the database.
- The database's own SQL as it is; several statements run in turn. Studio's notebook wrapper is taken off, so the cell's `ORDER BY` holds.
- Values read into grid cells: `DATE`, `TIME` and `TIMESTAMP` as text in UTC, `DECIMAL` with its scale, numbers past 2^53 and long decimals kept as text, binary as hex, arrays as JSON. JSON and Protobuf give the same rows.
- Stop drops the running request at once and closes the statement and the connection on the server.
- Errors as the database's message, without the Java exception chain; a missing or refused HTTP sign-in, the wrong HTTP scheme, the other serialization, a server that is not Avatica, a lost statement and a closed port each get their own message.
- No dbt profile: there is no maintained dbt adapter for Avatica.
- Rosetta CLI JDBC URL for Avatica's remote driver.
- Tested live on Avatica 1.30.0's standalone server with HSQLDB 2.7.4, JSON and Protobuf, with and without HTTP Basic and Digest.
