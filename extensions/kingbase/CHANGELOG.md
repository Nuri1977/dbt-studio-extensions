# Changelog

## 0.1.0

- KingbaseES connection: tile, form (host, port 54321, database `TEST`, user `SYSTEM` and password, SSL mode, optional schema with a "List schemas" picker and "Show only this schema in the Data tree", "Ask the server for English messages"), test, SQL Editor and Notebooks, Data tree.
- Queries run through node-postgres (`pg` 8.23.1), bundled in `vendor/pg.js`, over KingbaseES's PostgreSQL wire protocol; one session per saved connection, with the schema first on the search path.
- Errors: English server messages for superusers (`SET lc_messages TO 'C'`), and an English line with the SQLSTATE before a message in another language; hints for upper-case folding, `pg_*` catalog names and `pg_sleep`.
- Results: exact `BIGINT`, `NUMERIC` and `TINYINT` as text, dates, times, timestamps and intervals as the server's text, `BLOB` and `BYTEA` as `\x` hex.
- Stop: `SYS_CANCEL_BACKEND` from a second connection.
- Data tree from `information_schema` and the `sys_*` catalog: tables and views of every user schema (or the connection's schema only), KingbaseES type names, primary keys, foreign keys and serial columns; KingbaseES's own schemas and extension objects left out.
- No dbt profile (`dbt-postgres` cannot read the `sys_*` catalog) and no Rosetta JDBC URL.
