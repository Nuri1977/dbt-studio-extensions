# Changelog

## 0.1.0

- StarRocks connection: tile, form (host, query port, user, password, catalog, database with a "List databases" picker, TLS), test, SQL Editor and Notebooks queries with Stop (KILL QUERY), Data tree with tables, views, materialized views and primary key / unique key columns.
- Queries through the pure-JavaScript `mysql2` driver (3.27.0), bundled in `vendor/mysql2.js`. Dates, decimals and 64-bit integers come back as text, without time zone shifts or rounding.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-starrocks` (`type: starrocks`) profiles with the catalog, for the v1 (Python) engine. Saving the form stores the login and the database in Studio's keystore; the password reference has an empty default for users without a password.
- Rosetta CLI JDBC URL (`jdbc:mysql://`, MySQL Connector/J; `<catalog>.<database>` for an external catalog).
- Tested against StarRocks 3.3.9, with dbt-starrocks 1.12.3.
