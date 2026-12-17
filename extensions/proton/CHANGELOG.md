# Changelog

## 0.1.0

- Timeplus Proton connection: tile, form (host, HTTP port, dbt port, user, password, Use HTTPS with "Trust the server certificate", database with a "List databases" picker, streaming query window), test, SQL Editor and Notebooks queries with Stop (`KILL QUERY` by the query's id, then the request is dropped), Data tree with the streams and views of every user database from `system.columns`.
- Queries go to the HTTP port for historical queries (8123), so a SELECT on a stream returns the stored rows. A query with `SETTINGS query_mode='streaming'` runs for the streaming window (10 s by default) and shows the rows that arrived; 0 runs it until Stop.
- Talks to Proton with Node's own `http` and `https` and basic auth (Proton ignores the `X-ClickHouse-User` header), so it bundles no driver. Started from this registry's ClickHouse extension.
- Exact numbers: 64-bit integers and decimals come back as text.
- dbt support: `dbt-timeplus` (`type: timeplus`) profiles on the native port 7587. `dbt-macros/` has fixes for two dbt-timeplus 1.10.2 bugs (`dbt test` and `table` models).
- Rosetta CLI JDBC URL (`jdbc:proton://`, Timeplus Proton JDBC driver).
- Tested against Proton 3.0.34-rc.0 (Docker): 31 unit tests, 10 of 10 live checks; dbt debug, run and test pass with dbt-timeplus 1.10.2.
