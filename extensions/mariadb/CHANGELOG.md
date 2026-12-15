# Changelog

## 0.1.0

- MariaDB connection: tile, form (host, port, user, password, database with a "List databases" picker, TLS with "Trust the server certificate"), test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` from a second connection), Data tree with tables and views of every user database, primary keys, foreign keys and `AUTO_INCREMENT` columns.
- Queries through the pure-JavaScript `mysql2` driver (3.27.0), bundled in `vendor/mysql2.js`. Dates, decimals and 64-bit integers come back as text, without time zone shifts or rounding.
- Clear messages for a closed port, an unknown host, and users set up with the `ed25519` or `parsec` login plugins, which the driver cannot use.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-mysql` profiles with `type: mariadb`, for the v1 (Python) engine. dbt-mysql 1.7.0 needs dbt Core 1.7. Saving the form stores the login and the database in Studio's keystore; the password reference has an empty default.
- Rosetta CLI JDBC URL (`jdbc:mariadb://`, MariaDB Connector/J).
- Tested against MariaDB 11.8.10 (Docker), with dbt-core 1.7.20 and dbt-mysql 1.7.0.
