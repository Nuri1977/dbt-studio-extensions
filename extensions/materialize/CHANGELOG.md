# Changelog

## 0.1.0

- Materialize connection: tile, form (host, port, user, password, database, schema, cluster with a "List clusters" picker, SSL mode), test, SQL Editor and Notebooks queries with Stop (pg_cancel_backend from a second connection), Data tree with tables, views, materialized views and sources from `mz_catalog`.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, 64-bit integers and numerics come back as text, without time zone shifts or rounding. Every statement runs on the chosen cluster and search path.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-materialize` (`type: materialize`) profiles with the cluster and SSL mode, for the v1 (Python) engine. Saving the form stores the login, the database and the schema in Studio's keystore; the password reference has an empty default for the emulator's user without a password.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver, cluster as a startup option).
- Tested against the Materialize emulator v26.54.0, with dbt-materialize 1.9.14.
