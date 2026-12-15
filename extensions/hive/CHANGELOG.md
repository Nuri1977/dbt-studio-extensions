# Changelog

## 0.1.0

- Apache Hive connection: tile, form (host, port, binary or HTTP transport with its path, sign-in with a user name, LDAP, No SASL or a JSON Web Token, schema with a "List schemas" picker, TLS, Data tree filter), test, SQL Editor and Notebooks queries with Stop (CancelOperation), Data tree with tables, views and columns.
- Queries through HiveServer2 with the pure-JavaScript `hive-driver` (1.0.1), bundled in `vendor/hive-driver.js`. Row sets are decoded by the extension, so 64-bit integers, decimals, dates and timestamps come back as exact text, and complex types as JSON.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- Stop during a fetch is noticed, and rows are read until the server says there are no more.
- dbt support: `dbt-hive` (`type: hive`) profiles, for the v1 (Python) engine. Saving the form stores the login and the schema in Studio's keystore; the password reference has an empty default.
- Rosetta CLI JDBC URL (`jdbc:hive2://`, Hive JDBC).
- Tested against Apache Hive 4.0.1, with dbt-hive 1.12.0.
