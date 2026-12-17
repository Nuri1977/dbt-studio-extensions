# Changelog

## 0.1.0

- Vitess / PlanetScale connection: tile, form (Vitess or PlanetScale), test, SQL Editor and Notebooks queries over vtgate's MySQL protocol.
- Keyspaces as the Data tree's top level (shard database names put back), with primary and secondary vindexes on sharded columns; keyspace picker with shards.
- Show keyspaces and shards: version, shards and the tablets of each shard by type.
- Tablet type (primary, replica, rdonly via `keyspace@type`), workload (OLTP, OLAP) and query timeout settings.
- Stop: `KILL QUERY` where vtgate allows it (`--allow-kill-statement`), otherwise closes the connection and says so.
- dbt support: `dbt-mysql` profiles (`type: mysql`, the keyspace as `schema`), plus `dbt-macros/vitess.sql` for sharded keyspaces (tables filled with INSERT ... SELECT and given a vindex, listing under the keyspace name, views in place).
- Rosetta CLI JDBC URL (MySQL Connector/J).
- Tested live on vttestserver (Vitess, MySQL 8.0.43); dbt debug, run and test pass with dbt-mysql 1.7.0. PlanetScale not tested.
