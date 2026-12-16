# Changelog

## 0.1.0

- Citus connection (the coordinator of a self-managed cluster, Azure Cosmos DB for PostgreSQL, or the `citusdata/citus` Docker image): tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection, also across shards), Data tree with tables and views of every user schema, primary keys, foreign keys and serial columns.
- Data tree: the columns of Citus tables carry their kind (`citus_table_type`: distributed, reference or local), the distribution column and the colocation group. Citus's schemas (`citus`, `citus_internal`, `columnar`, `columnar_internal`), its views in `public` and the shards are left out.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `bigint` and `numeric` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`) against the coordinator; models become distributed or reference tables with a post-hook. They also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against Citus 13.0 on PostgreSQL 17.2 (`citusdata/citus:13.0` Docker image), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
