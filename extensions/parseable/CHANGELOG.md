# Changelog

## 0.1.0

- Parseable connection (a standalone server or a cluster's query node, self-managed or the `parseable/parseable` Docker image): tile, form with base path, HTTPS, user and password and a time window, test, SQL Editor and Notebooks queries with Stop, Data tree (log streams as tables under `public`, with their fields and Arrow types), log stream list.
- Talks to Parseable's HTTP API with Node's own `http` and `https`, so it bundles no driver. Two query forms: SQL (Apache DataFusion) through `POST /api/v1/query`, and requests such as `GET /api/v1/logstream` with answers shown as rows. Only reads and the writes on one log stream named in full (create, send events, delete) run.
- Every query runs in a time range, as Parseable requires: the connection's time window (last 7 days by default, or 15 minutes to 365 days, or all events), or a `-- range:` line for one run (`-- range: 30d`, `-- range: all`, `-- range: 2026-12-01 to 2026-12-08`).
- A `SELECT` without `LIMIT` gets `LIMIT 10000`, and Studio's notebook wrapper is taken off, so the inner `ORDER BY` holds.
- Column types come from the log streams' schemas; whole numbers past 2^53 are kept as text, every digit.
- Stop drops the request at once. Parseable has no way to stop a running query, so the server finishes the work.
- No dbt profile: there is no dbt adapter for Parseable. No Rosetta CLI URL: Parseable has no JDBC driver.
- Tested live on Parseable v2.3.1 in Docker (`parseable local-store`).
