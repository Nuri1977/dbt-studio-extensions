# Changelog

## 0.1.0

- TimescaleDB connection: tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection), Data tree with tables (hypertables included) and views (continuous aggregates included) of every user schema, with primary keys and foreign keys. TimescaleDB's own schemas (`_timescaledb_*`, `timescaledb_information`, ...) are left out.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `bigint` and `numeric` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-timescaledb` profiles (`type: timescaledb`), which add hypertable, continuous aggregate and compression settings to models; for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against TimescaleDB 2.32.3 on PostgreSQL 17.12 (`timescale/timescaledb` Docker image), with dbt-core 1.12.8 and dbt-timescaledb 1.12.0.
