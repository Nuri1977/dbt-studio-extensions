# Changelog

## 0.1.0

- Apache Druid connection: tile, form (host, port of the Router or a Broker, no sign-in or user name and password, HTTPS, a "List datasources" check, the SQL session's time zone), test, SQL Editor and Notebooks queries with Stop, Data tree with datasources, lookups, views and columns.
- Queries over the Druid SQL API (`POST /druid/v2/sql`, array results with SQL types), with Node's own http and https: nothing to bundle. BIGINT values beyond 2^53 come back exact, DATE as its day, arrays as JSON text. Stop cancels the query on the server (`DELETE /druid/v2/sql/{sqlQueryId}`).
- INSERT and REPLACE run as SQL-based ingestion tasks (`POST /druid/v2/sql/task`) and are followed to their end; Stop shuts the task down. SET statements are sent with the statement after them.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order. Results are capped at 10,000 rows (`sqlOuterLimit`).
- No dbt profile: there is no maintained dbt adapter for Druid (`capabilities.dbt: false`).
- Rosetta CLI JDBC URL (`jdbc:avatica:remote:url=...`, the Avatica JDBC driver).
- Tested against Apache Druid 34.0.0.
