# Changelog

## 0.1.0

- Apache Impala connection: tile, form (host, port, binary or HTTP transport with its path, no sign-in, LDAP or a JSON Web Token, schema with a "List schemas" picker, TLS, Data tree filter), test, SQL Editor and Notebooks queries with Stop (CancelOperation), Data tree with tables, views and columns.
- Queries through the coordinator's HiveServer2 endpoint with the pure-JavaScript `hive-driver` (1.0.1), bundled in `vendor/hive-driver.js`. Row sets are decoded by the extension, so 64-bit integers, decimals, dates and timestamps come back as exact text.
- Sessions set `FETCH_ROWS_TIMEOUT_MS=1000`, so Stop acts within about a second.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-impala` (`type: impala`) profiles, for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:hive2://`, Hive JDBC).
- Tested against Apache Impala 4.5.0, with dbt-impala 1.12.0.
