# Changelog

## 0.1.0

- Teiid connection: tile, form (host, ODBC port 35432, VDB and optional VDB version, user and password, SSL mode, optional model with a "List models" picker, "Show Teiid's system schemas"), test, SQL Editor and Notebooks, Data tree.
- Queries run through node-postgres (`pg` 8.23.1), bundled in `vendor/pg.js`, over Teiid's ODBC transport (PostgreSQL wire protocol); one Teiid session per saved connection.
- Errors: a line of help for Teiid's common codes (login, missing VDB, syntax, missing table or column, ambiguous names, data roles, SSL) before Teiid's own message.
- Results: exact `long`, `biginteger` and `bigdecimal` as text, dates, times and timestamps as the server's text, `varbinary` and `blob` as `\x` hex.
- Stop: closes the session, since Teiid ignores the protocol's cancel request; Teiid ends the running request with the session.
- Data tree from the `SYS` schema: models, tables and views (virtual models as views), Teiid type names, primary keys and foreign keys; `SYS`, `SYSADMIN` and `pg_catalog` left out unless asked for.
- No dbt profile (there is no dbt adapter for Teiid) and no Rosetta JDBC URL.
