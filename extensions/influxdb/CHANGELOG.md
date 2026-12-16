# Changelog

## 0.1.0

- InfluxDB connection: tile, form (URL, API v3 or v1, query language SQL or InfluxQL, token, a v1 user name, database with a "List databases" picker, skipping TLS certificate verification), test, SQL Editor and Notebooks, Data tree.
- InfluxDB 3 Core and Enterprise over the v3 HTTP API: SQL through `/api/v3/query_sql` and InfluxQL through `/api/v3/query_influxql`, answered as JSON lines, with `Authorization: Bearer <token>`. A first line `-- influxql` or `-- sql` picks the language of a run.
- InfluxDB 1.x, 2.x and Cloud over the v1 API (`/query`, InfluxQL), with a token or a 1.x user name and password; series become rows with the measurement and tags as columns.
- Browse and query only: InfluxQL statements that write or change the server are not run.
- SQL columns and types from DataFusion's `DESCRIBE`, so all-null columns and empty answers keep their columns. Integers past 2^53 as exact text, times as ISO text. Up to 100,000 rows.
- Notebook row cap: put on the SQL query itself (keeps `ORDER BY`); InfluxQL cells unwrapped and limited.
- Stop drops the HTTP request; InfluxDB ends the query.
- Data tree: each database a schema, measurements as tables, columns marked as tag, field or time (`columnProperties` role).
- No dbt profile (no dbt adapter for InfluxDB) and no Rosetta JDBC URL.
- Tested against InfluxDB 3 Core 3.12.3 (`influxdb:3-core` Docker image).
