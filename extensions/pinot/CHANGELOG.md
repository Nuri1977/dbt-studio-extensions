# Changelog

## 0.1.0

- Apache Pinot connection: tile, form (Broker host and port, Controller host and port, no sign-in, user name and password or a Bearer token, HTTPS, a "List tables" check, the multi-stage engine switch and a query timeout), test, SQL Editor and Notebooks queries with Stop, Data tree with tables and columns.
- Queries over the Broker's REST API (`POST /query/sql`), with Node's own http and https: nothing to bundle. LONG values beyond 2^53 come back exact, BIG_DECIMAL as exact text, arrays and JSON as JSON text. Pinot's Java errors are cut down to the line that says what went wrong. Stop cancels the query on the Broker (`DELETE /clientQuery/{id}`).
- A SELECT without LIMIT gets `LIMIT 10000`, because Pinot would otherwise return 10 rows. Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- Tables and schemas from the Controller (`GET /tables`, `GET /tables/{name}/schema`).
- No dbt profile: there is no maintained dbt adapter for Pinot (`capabilities.dbt: false`).
- Rosetta CLI JDBC URL (`jdbc:pinot://...`, the Pinot JDBC driver).
- Tested against Apache Pinot 1.3.0.
