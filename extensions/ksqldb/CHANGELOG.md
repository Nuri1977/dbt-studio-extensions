# Changelog

## 0.1.0

- ksqlDB connection: tile, form (host, port, HTTPS with a trust-the-certificate option, optional user and password, where push queries start, push query row and time limits, a Check server button), test, SQL Editor and Notebooks, Data tree.
- ksqlDB SQL over the REST API with Node's own HTTP clients: `SELECT` and `PRINT` through `/query-stream` over HTTP/2 (HTTP/1.1 when the server has no HTTP/2), every other statement through `/ksql`, `/info` for the version.
- Pull queries read to their end (at most 10,000 rows); push queries (`EMIT CHANGES`) and `PRINT` end after the connection's row limit (100) or time limit (10 seconds) with the rows that came.
- Stop and the limits end a push query with `/close-query` and its query id on the same HTTP/2 connection, then close the stream; queries are never terminated by the extension.
- `/ksql` answers as rows (`SHOW`, `DESCRIBE` with key columns, `CREATE` / `DROP` status); `SET` / `UNSET` properties within a run; statements of a run wait for each other.
- `BIGINT` past 2^53 as exact text; `STRUCT`, `MAP`, `ARRAY` as JSON text.
- Notebook cap as `LIMIT n` (after `EMIT CHANGES`); the Data tree menu's SQL without `STREAMS.` / `TABLES.`, and `PRINT` for a topic.
- Data tree: streams (tables), tables (views, key as primary key) and Kafka topics.
- No dbt profile (no dbt adapter for ksqlDB) and no Rosetta JDBC URL.
- Tested against ksqlDB 0.29.0 with Apache Kafka 3.8.1.
