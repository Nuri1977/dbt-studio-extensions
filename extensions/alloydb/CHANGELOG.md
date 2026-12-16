# Changelog

## 0.1.0

- AlloyDB connection (AlloyDB Omni, for example the `google/alloydbomni` Docker image, and AlloyDB for PostgreSQL on Google Cloud over its public IP or the AlloyDB Auth Proxy): tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection), Data tree with tables and views of every user schema, primary keys, foreign keys and serial columns.
- Data tree: vector columns show their size (`vector(768)`). The schemas of `google_ml_integration` (`google_ml`, `ai`), other `google_*` and `alloydb*` schemas, and the system views AlloyDB's extensions add to `public` (`g_columnar_*`, `google_db_advisor_*`, `pg_stat_ann_*`) are left out.
- A Google Cloud instance reached without TLS gets a hint to set SSL mode to require.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `bigint` and `numeric` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`); they also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against AlloyDB Omni on PostgreSQL 16.14 (`google/alloydbomni:latest` Docker image, build `alloydb_omni_pg16_20260912`), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
