# Changelog

## 0.1.0

- Exasol connection: tile, form (host, port, user, password, schema with a "List schemas" picker, TLS, certificate check, certificate fingerprint and Data tree schema filter as advanced settings), test, SQL Editor and Notebooks queries with Stop (`abortQuery`), Data tree with tables, views, primary keys and foreign keys.
- Queries through Exasol's WebSocket JSON API (protocol 3) over the pure-JavaScript `ws` client (8.23.2), bundled in `vendor/ws.js`. Decimals and integers beyond 2^53 come back as text, dates and timestamps as Exasol sends them. Large results are fetched in pieces, up to 10,000 rows.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-exasol` (`type: exasol`) profiles with the `dsn` (and the certificate fingerprint), for the v1 (Python) engine. Saving the form stores the login and the schema in Studio's keystore; the password reference has an empty default.
- Rosetta CLI JDBC URL (`jdbc:exa:host[/fingerprint]:port;schema=...`, Exasol JDBC driver).
- Tested against Exasol 2026.1.2 (`exasol/docker-db`), with dbt-exasol 1.12.3.
