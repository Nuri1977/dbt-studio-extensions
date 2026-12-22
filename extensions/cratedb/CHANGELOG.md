# Changelog

## 0.1.1

- The note under the form now names the right dbt adapter, dbt-cratedb2.
- Checked in the Rosetta Studio 1.8.2 desktop app.

## 0.1.0

- CrateDB connection: tile, form, test, SQL Editor and Notebooks queries with Stop, Data tree with tables and views of every user schema, schema picker.
- The schema is the connection's search path from the start (`-c search_path=<schema>,doc`).
- **Stop**: CrateDB has no `pg_cancel_backend`. Each statement Studio runs carries a short comment tag; Stop finds the statement by its tag in `sys.jobs` and ends it with `KILL '<job id>'` from a second connection. The first connection keeps working.
- The Data tree reads `information_schema`: tables and views of every user schema with their primary keys and generated ids (`gen_random_text_uuid()`). CrateDB has no foreign keys.
- Writes become visible to queries after a refresh (about once a second, or right away with `REFRESH TABLE`).
- dbt support: dbt-cratedb2 profiles (`type: cratedb`), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against CrateDB 6.1.6 (`crate:6.1`, single node, Docker).
