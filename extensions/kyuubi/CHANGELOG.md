# Changelog

## 0.1.0

- Apache Kyuubi connection: tile, form (host, port, binary or HTTP transport with its path, sign-in with a user name, a password or No SASL, schema with a "List schemas" picker, TLS, engine settings, catalog, Data tree filter), test (which then names the engine and its version), SQL Editor and Notebooks queries with Stop (CancelOperation), Data tree with databases, tables, views and columns.
- Queries in Spark SQL through Kyuubi's HiveServer2 Thrift frontend, with the pure-JavaScript `hive-driver` (1.0.1), bundled in `vendor/hive-driver.js` (the same bundle as the Apache Spark extension). Row sets are decoded by the extension, so 64-bit integers, decimals, dates and timestamps come back as exact text, and complex types as JSON.
- Engine settings (`key=value` lines) are sent when the session opens, so `kyuubi.engine.share.level`, `spark.*` and other session settings can be chosen per connection.
- Stop ends the query at once and sends CancelOperation, without waiting for Kyuubi's status long poll.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-spark` (`type: spark`) profiles with the `thrift` method, engine settings as `server_side_parameters`, for the v1 (Python) engine. Saving the form stores the login and the schema in Studio's keystore; the password reference has an empty default.
- Rosetta CLI JDBC URL (`jdbc:kyuubi://`, Kyuubi's JDBC driver).
- Tested against Apache Kyuubi 1.10.2 with a Spark 3.5.2 engine (local mode), with dbt-spark 1.11.1 (PyHive) on dbt 1.12.8.
