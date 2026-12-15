# Changelog

## 0.1.0

- CockroachDB connection: tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`CANCEL QUERIES` by the session's id, from a second connection), Data tree with tables and views of every user schema, primary keys, foreign keys and `unique_rowid()` columns. Hidden columns (the `rowid` of a table without a primary key) are left out.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `INT8` and `DECIMAL` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`), which also run on the v2 (Rust) engine. The CockroachDB adapter (dbt-cockroachdb) needs dbt Core 1.1 and is not used.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against CockroachDB v25.4.1 (single node, insecure), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
