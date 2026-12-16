# Changelog

## 0.1.0

- TiDB connection (TiDB Cloud, self-managed or Docker): tile, form, test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` from a second connection), Data tree from `information_schema` with keys, database picker.
- dbt support: `dbt-tidb` profiles (`server`, `schema`, no `database`).
- Rosetta CLI JDBC URL (MySQL Connector/J).
- Tested live on TiDB 8.5.1 in Docker; dbt debug, run and test pass with dbt-tidb 1.6.4.
