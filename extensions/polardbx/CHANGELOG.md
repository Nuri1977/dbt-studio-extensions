# Changelog

## 0.1.0

- PolarDB-X connection (open-source Docker or Kubernetes, managed): tile, form, test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` from a second connection), statements of one run split and sent one by one.
- Database picker with each database's mode (AUTO or DRDS); Check server with versions, compute and storage nodes and the database's mode.
- Data tree from `information_schema` with keys, view columns from `DESC`, and per column how the table is spread: partitioned / broadcast / single, the partitioning (AUTO and DRDS mode), partition keys, table group and global indexes.
- dbt support: `dbt-mysql` profiles, and `macros/polardbx_dbt_fixes.sql` written into the project (views, CREATE TABLE AS with GROUP BY, incremental models without temporary tables).
- Rosetta CLI JDBC URL (MySQL Connector/J).
- Tested live on PolarDB-X 2.4.0 (all-in-one Docker image); dbt debug, run and test pass with dbt-mysql 1.7.0.
