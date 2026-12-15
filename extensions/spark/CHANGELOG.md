# Changelog

## 0.1.0

- Apache Spark connection: tile, form (host, port, binary or HTTP transport with its path, sign-in with a user name, LDAP, No SASL or an access token, schema with a "List schemas" picker, TLS, catalog, Data tree filter), test, SQL Editor and Notebooks queries with Stop (CancelOperation), Data tree with tables, views and columns.
- Queries through the Spark Thrift Server with the pure-JavaScript `hive-driver` (1.0.1), bundled in `vendor/hive-driver.js`. Row sets are decoded by the extension, so 64-bit integers, decimals, dates and timestamps come back as exact text, and complex types as JSON.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-spark` (`type: spark`) profiles with the `thrift` method (and `http` for Databricks), for the v1 (Python) engine. Saving the form stores the login and the schema in Studio's keystore; the password reference has an empty default.
- Rosetta CLI JDBC URL (`jdbc:hive2://`, Hive JDBC).
- Tested against Apache Spark 3.5.3, with dbt-spark 1.11.1 (PyHive).
