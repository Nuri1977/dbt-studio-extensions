# Changelog

## 0.1.0

- RisingWave connection: tile, form, test, SQL Editor and Notebooks queries with Stop, Data tree with tables and views of every user schema, schema picker.
- The schema is set with `SET search_path` right after connecting (RisingWave does not take it as a startup option).
- **Stop** finds the session in `SHOW PROCESSLIST` and ends its statement with `KILL '<worker:session>'` from a second connection (`pg_cancel_backend` does not stop a RisingWave statement).
- The Data tree reads `information_schema` and `rw_catalog`: tables, views and materialized views with their primary keys. RisingWave has no foreign keys.
- dbt support: dbt-risingwave profiles (`type: risingwave`), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against RisingWave v3.0.6 (`risingwavelabs/risingwave`, single node, Docker).
