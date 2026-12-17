# Changelog

## 0.1.0

- H2 Database connection: tile, form (host, port 5435 of H2's PostgreSQL-compatible server, database path such as `~/demo` or `./demo`, user `sa` and password, an optional schema with a "List schemas" picker), test, SQL Editor and Notebooks, Data tree.
- Queries are H2 SQL over H2's PostgreSQL-compatible server (`org.h2.tools.Server -pg`), with the bundled node-postgres driver (`vendor/pg.js`, the same bundle as the CedarDB extension's); no Java is needed on the computer. Several statements separated by `;` run in order and the last result is shown; Studio's notebook row cap becomes a `LIMIT` on the query.
- Results: dates, times, timestamps, `BIGINT` and `NUMERIC` as the text H2 sent (exact, not shifted into the local time zone), binary values as `\x` hex, arrays as JSON text.
- Stop: a PostgreSQL cancel request (process id and secret key), which H2's server honours; `CALL CANCEL_SESSION(<id>)` from a second connection if the statement still runs, and closing the connection as the last resort.
- Data tree: schemas (without `information_schema` and `pg_catalog`), tables and views, columns with types, nullability and identity columns, primary keys and foreign keys, all from H2's own `INFORMATION_SCHEMA`.
- Clear messages for the sign-in errors H2's PostgreSQL server reports only by dropping the connection (wrong login, a path outside `-baseDir`, a database made with H2's default upper-case folding).
- No dbt profile (no dbt adapter for H2) and no Rosetta JDBC URL.
