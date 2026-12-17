# Changelog

## 0.1.1

- The Session init SQL box is 8 lines high (long scripts scroll) with a monospace font. Studio pins inputs to 48px, so the box drew long scripts over the fields around it.

## 0.1.0

- Apache Flink SQL connection through the Flink SQL Gateway REST API (v2 or later, Flink 1.17+): tile, form, Test Connection, SQL Editor and Notebooks queries with Stop (cancels the operation and its Flink job), Data tree of catalogs, databases, tables, views and columns, catalog and database pickers.
- One gateway session per connection, kept open with a heartbeat and opened again when the gateway drops it. Batch mode by default (INSERT waits for its job), or streaming with a row limit and a time limit; streaming changelogs are shown as the table they describe.
- Session init SQL, run on every new session, for tables in Flink's in-memory, per-session default catalog.
- BIGINT and DECIMAL values come back exactly (no rounding, DECIMAL keeps its scale).
- Talks to the gateway with Node's own `http` and `https`, so it bundles no driver.
- dbt support: `dbt-flink-adapter` profiles. Rosetta CLI JDBC URL (Flink JDBC driver).
- Tested live on Flink 1.20.6 in Docker (14 of 14 checks); dbt debug, run and test pass with dbt-flink-adapter 1.3.11 (dbt-core 1.3.8, Python 3.10).
