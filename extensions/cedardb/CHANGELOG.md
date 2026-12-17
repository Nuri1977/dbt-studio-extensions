# Changelog

## 0.1.0

- CedarDB connection (the `cedardb/cedardb` Docker image, Community or Enterprise edition, or a self-managed server): tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection), Data tree with tables and views of every user schema, primary keys, foreign keys, serial and identity columns.
- Data tree: CedarDB's own `vector` type shows its size (`vector(768)`), read from `atttypmod`: CedarDB's catalog lists it as an array type and `format_type` leaves the size out.
- Errors for CedarDB's missing `pg_sleep` and for views of the Enterprise edition (`pg_stat_activity`) say so.
- dbt projects on a CedarDB connection get `macros/cedardb_rename_relation.sql` (through Studio's dbt project steps), which lets a table model be rebuilt: CedarDB refuses `ALTER TABLE ... RENAME` in a transaction after the new table was created in it. A file of that name the user wrote is kept; the unchanged file is taken out when the project moves to another connection.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `bigint` and `numeric` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`); they also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against CedarDB v2026-12-02 (PostgreSQL 16.3 compatible, `cedardb/cedardb:latest` Docker image, Community edition), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
