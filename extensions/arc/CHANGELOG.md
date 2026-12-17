# Changelog

## 0.1.0

- Arc connection: tile, form (host, port, API token or no sign-in, an optional default database with a "List databases" picker, HTTPS), test, SQL Editor and Notebooks queries with Stop, Data tree with databases, measurements and their columns.
- Queries over Arc's HTTP API (`POST /api/v1/query`), with Node's own http and https: nothing to bundle. Column types come from `DESCRIBE` of the query, sent alongside it. Integers beyond 2^53 come back exact, DATE as its day.
- A script runs statement by statement (Arc takes one statement a request). A `database.measurement` name with a default database set is sent again without the `x-arc-database` header, which Arc refuses together.
- Stop drops the running request (Arc's open source server has no cancel call).
- Results are capped at 10,000 rows (`LIMIT` added to a query without one); notebooks put their row cap on the query itself.
- Data tree from `/api/v1/databases`, `/api/v1/databases/{db}/measurements` and the measurement schema endpoint, with `SHOW DATABASES`, `SHOW TABLES FROM` and `DESCRIBE` for older servers.
- No dbt profile: there is no dbt adapter for Arc (`capabilities.dbt: false`). No Rosetta JDBC URL: Arc has no JDBC driver.
- Tested against Arc 26.09.4.
