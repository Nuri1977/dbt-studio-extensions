# Changelog

## 0.1.0

- GreptimeDB connection (standalone, a cluster's frontend, GreptimeCloud or Docker) over the MySQL protocol: tile, form, test, database picker.
- SQL Editor and Notebooks: SQL, range queries (`RANGE` / `ALIGN`) and PromQL through `TQL EVAL`; Studio's notebook row cap keeps `ORDER BY`, and TQL, SHOW and DESCRIBE cells run unwrapped.
- Stop: the statement is found in `information_schema.process_list` by its connection's client address and ended with `KILL '<process id>'`; without a process list the connection is closed.
- Data tree from `information_schema`: every user database, each table's time index and tags (the primary key, in key order) marked, views with their columns.
- Browse and query only: no dbt profile (dbt-mysql connects but cannot build models on GreptimeDB) and no Rosetta JDBC URL.
- Tested live on GreptimeDB 1.3.2 in Docker (11 of 11 checks).
