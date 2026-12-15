# Changelog

## 0.1.0

- Firebolt connection, Core (free, self-hosted, no login) or Cloud (service account): tile, form, test, SQL Editor and Notebooks queries with Stop (`CANCEL QUERY` found by the statement's `query_label`), Data tree from `information_schema` with primary index columns, database picker.
- Talks to Firebolt's HTTP API with Node's own `http` and `https`, so it bundles no driver. Cloud: access token, system engine URL, `USE DATABASE` / `USE ENGINE` and the session headers Firebolt sends back.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-firebolt` profiles for Core (`url`) and Cloud (`client_id`, `client_secret`, `account_name`, `engine_name`). dbt-firebolt 1.11.0 reaches Core only at localhost:3473.
- Rosetta CLI JDBC URL (Firebolt JDBC driver 3).
- Unit tested only; the live test waits for a Firebolt Core server (see README).
