# Changelog

## 0.1.0

- Databend connection (Databend Cloud or self-hosted): tile, form, test, SQL Editor and Notebooks queries with Stop (the statement's kill page), Data tree from `information_schema`, database picker.
- Talks to Databend's HTTP query API with Node's own `http` and `https`, so it bundles no driver. Statements run one by one with the session carried over.
- dbt support: `dbt-databend-cloud` profiles.
- Rosetta CLI JDBC URL (Databend JDBC driver).
- Tested live on Databend in Docker; dbt debug, run and test pass with dbt-databend-cloud 1.8.1.
