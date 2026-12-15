# Changelog

## 0.1.0

- Greenplum connection: tile, form, test, SQL Editor and Notebooks queries with Stop, Data tree with tables and views of every user schema, schema picker.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection; the first connection stays open.
- The Data tree reads `information_schema`: tables and views of every user schema, primary keys and foreign keys. Greenplum's own schemas (`gp_toolkit`, `pg_aoseg`, `pg_bitmapindex`, `pg_ext_aux`) are left out.
- Greenplum DDL runs as written: `DISTRIBUTED BY (...)`, `DISTRIBUTED RANDOMLY`, `WITH (appendoptimized=true, orientation=column)`.
- dbt support: dbt-greenplum profiles (`type: greenplum`), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against Greenplum 6.27.1 (`woblerr/greenplum` Docker image, single node).
