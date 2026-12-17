# Changelog

## 0.1.0

- InterSystems IRIS connection (IRIS, IRIS for Health, IRIS Community Edition): tile, form with namespace and schema pickers, test, SQL Editor and Notebooks queries with Stop (`%SYSTEM.CancelQuery` from a second connection), Data tree from `INFORMATION_SCHEMA` with primary and foreign keys, system schemas hidden unless asked for.
- Talks to the IRIS superserver (port 1972) with its own pure-JavaScript xDBC client, so it bundles no driver or native binary. Dates, times, `%PosixTime` timestamps, decimals and stream columns are shown as text the way the IRIS SQL shell shows them.
- dbt support: `dbt-iris` profiles.
- Rosetta CLI JDBC URL (InterSystems JDBC driver).
- Tested live on `intersystemsdc/iris-community` (IRIS 2026.1) in Docker; dbt debug, run and test pass with dbt-iris 2.0.0.
