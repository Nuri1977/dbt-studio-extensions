# Changelog

## 0.1.0

- YugabyteDB connection (YSQL): tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection), Data tree with tables and views of every user schema, primary keys, foreign keys and serial columns.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `bigint` and `numeric` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`), as YugabyteDB documents; they also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against YugabyteDB 2026.1.3.2 (PostgreSQL 15.12 compatible, `yugabytedb/yugabyte` Docker image), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
