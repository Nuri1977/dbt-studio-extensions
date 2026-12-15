# Changelog

## 0.1.0

- Apache Kylin connection: tile, form (host, port, project with a "List projects" check, user name and password, HTTPS, a query timeout), test, SQL Editor and Notebooks queries with Stop, Data tree with tables and columns.
- Queries over the Kylin REST API (`POST /kylin/api/query`, the v4 public API, with Kylin 4's answer shape read too), with Node's own http and https: nothing to bundle. Values come typed from Kylin's column types; BIGINT beyond 2^53 and DECIMAL stay exact text. Kylin's messages are cut down to what went wrong, without the SQL and Java class names.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order. Results are capped at 10,000 rows.
- Tables and columns as Kylin's JDBC driver reads them, with the models' primary keys.
- No dbt profile: there is no maintained dbt adapter for Kylin (`capabilities.dbt: false`).
- Rosetta CLI JDBC URL (`jdbc:kylin://...`, the Kylin JDBC driver).
- Tested against Apache Kylin 5.0.2.
