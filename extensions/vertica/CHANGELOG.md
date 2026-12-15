# Changelog

## 0.1.0

- Vertica connection: tile, form (host, port, database, user, password, TLS mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`INTERRUPT_STATEMENT` by the session and statement id, from a second connection), Data tree with tables and views of every user schema from `v_catalog`, with primary keys, foreign keys and `IDENTITY` columns.
- Queries through Vertica's own pure-JavaScript driver `vertica-nodejs` (1.1.4), bundled in `vendor/vertica.js`. Integers beyond 2^53, `NUMERIC`, dates, times, timestamps and intervals come back as text; binary values as `\x...` hex.
- The schema is set as the session's search path (`SET SEARCH_PATH TO <schema>, public`) when the connection opens; a schema that does not exist yet keeps Vertica's default.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-vertica` profiles (`type: vertica`, `ssl` on for any TLS mode), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:vertica://`, Vertica JDBC driver, with `TLSmode` and `SearchPath`).
- Tested against Vertica Community Edition 24.1.0 (Docker), with dbt-core 1.12.8 and dbt-vertica 1.12.0.
