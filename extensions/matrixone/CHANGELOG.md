# Changelog

## 0.1.0

- MatrixOne connection (MatrixOne Cloud, self-managed or Docker): tile, form with Account, User and Role (joined into the `account:user:role` login), test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` from a second connection), database picker.
- Check account button: release, build, account, user, role, snapshots and stages.
- Data tree from `information_schema`: vector column types, external tables as `EXTERNAL TABLE`, hidden `__mo_` tables and columns left out, primary keys from `COLUMN_KEY`.
- dbt support: `dbt-mysql` profiles, with two macros in `dbt-macros/` for MatrixOne (table rename outside the transaction, views with `CREATE OR REPLACE VIEW`).
- Rosetta CLI JDBC URL (MySQL Connector/J).
- Tested live on MatrixOne v4.2.9 in Docker; dbt debug, run and test pass with dbt-mysql 1.7.0.
