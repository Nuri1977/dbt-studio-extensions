# KingbaseES for Rosetta Studio

Adds **KingbaseES** (KingbaseES V8, the database server from Kingbase) as a database connection (port 54321 by default).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **KingbaseES** | `kingbase` | `pg` (node-postgres), bundled in `vendor/pg.js`: KingbaseES speaks PostgreSQL's wire protocol | none (below) | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **KingbaseES SQL** (its own dialect: PostgreSQL's SQL with Oracle-style additions) in the SQL Editor and Notebooks (with **Stop**), and shows schemas, tables, views and columns with keys and serial columns in the Data tree.

Nothing else needs to be installed: the driver is plain JavaScript inside the extension.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.kingbase-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. **Connections → Add**, pick KingbaseES, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `54321` | The KingbaseES server and its port (`port` in `kingbase.conf`). |
| Database | `TEST` | `TEST` is the database every KingbaseES server is created with. |
| User / Password | `SYSTEM` / empty | `SYSTEM` is the superuser `initdb` creates; its password is set at `initdb` (Docker images: `SYSTEM_PASSWORD`). Stored in Studio's keystore. |
| SSL mode | `disable` | `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`, as in libpq. |
| Schema | empty | Optional. Put first on the search path (`SET search_path TO "<schema>", PUBLIC`), so unqualified names look there first. Taken as written (quoted), so pick it from **List schemas**, which fills a picker from the server with KingbaseES's own schemas left out. Empty: the server's search path (the user's own schema, then `PUBLIC`). Test Connection reports a schema that does not exist. |
| Show only this schema in the Data tree | off | With a schema set: the Data tree shows only that schema. Off: every user schema of the database. |
| Ask the server for English messages | on | KingbaseES writes its messages in the server's language, often Chinese. With this on, each connection runs `SET lc_messages TO 'C'`. Only a superuser (such as `SYSTEM`) may do that; for other users it is skipped quietly. Either way, the errors met most (wrong login, missing database, schema, table or column, syntax error, permission denied and others) start with an English line naming the SQLSTATE, followed by the server's own message. A failed login is always answered in the server's language, since it comes before any statement. |

## Writing queries

Queries are **KingbaseES SQL**, sent as typed:

```sql
SELECT CARRIER, FLIGHT_NO, ORIGIN, DEST, DEPARTS, DELAY_MINUTES FROM DEMO.FLIGHTS ORDER BY DEPARTS;
SELECT CARRIER, COUNT(*) AS FLIGHTS, AVG(DELAY_MINUTES) AS AVG_DELAY FROM DEMO.FLIGHTS GROUP BY CARRIER ORDER BY AVG_DELAY DESC;
SELECT * FROM DEMO.DELAYED_FLIGHTS;
SELECT NVL(NULL, 'x') AS A, DECODE(1, 1, 'one', 'other') AS B, SYSDATE FROM DUAL;
SELECT version();
```

- **Names**: unquoted names fold to **upper case** (`flights` is `FLIGHTS`), and the default schema is `PUBLIC`. A server created with `initdb --case-insensitive` (the usual Docker images) instead keeps names as written and matches them in any case, quoted or not. A "relation does not exist" error gets a hint about this. The Data tree menu's SQL uses upper-case names and double quotes only where needed.
- **Catalog**: PostgreSQL's `pg_*` catalog is renamed `sys_*` (`sys_class`, `sys_namespace`, `sys_tables`, `sys_stat_activity`, `SYS_BACKEND_PID()`, `SYS_CANCEL_BACKEND()`); `information_schema` works as in PostgreSQL. `pg_sleep` is `sys_sleep(seconds)`; an error naming a `pg_*` table or `pg_sleep` says so.
- Oracle-style SQL works alongside PostgreSQL's: `DUAL`, `NVL`, `DECODE`, `ROWNUM`, `SYSDATE`, `CLOB` and `BLOB`. By default an empty string is stored as `NULL`, as in Oracle.
- **Row limits**: `LIMIT n OFFSET m`, `FETCH FIRST n ROWS ONLY`, `ROWNUM <= n`.
- Several statements separated by `;` run in order on one connection; the last result is shown.
- Notebooks: Studio's row-cap wrapper is replaced by a `LIMIT` on the query itself, so its `ORDER BY` is kept; a query that already limits itself (`LIMIT`, `FETCH`, `OFFSET`, `ROWNUM`) is left as Studio wrapped it.
- Queries on one saved connection share one session (kept for five minutes of quiet), so `SET` and temporary tables carry over between runs.

## Results

- Columns are the query's labels in order, with their type ids.
- `SMALLINT`, `INTEGER`, `REAL`, `DOUBLE PRECISION` as numbers; `BIGINT`, `NUMERIC` and `TINYINT` as exact text (`9007199254740993`, `12.50`).
- `DATE`, `TIME`, `TIMESTAMP` (with or without time zone) and `INTERVAL` as the server's own text (`2026-01-02`, `2026-02-03 10:00:00.250000`), never shifted into the computer's time zone.
- `CLOB` and text as text; `BYTEA` and `BLOB` as `\x` hex; `JSON` as its text; arrays as JSON.

## Stop

Stop opens a second connection and runs `SELECT SYS_CANCEL_BACKEND(<process id>)` for the running statement's session, as `ksql` does on Ctrl+C. The statement ends with "Query cancelled"; the session stays open for the next run. Live, `sys_stat_activity` showed the statement gone at once.

## Data tree

- Every user schema of the connection's database (or only the connection's schema), from `information_schema` with `sys_class`, `sys_namespace` and `sys_attribute`: tables and views, columns with KingbaseES's own type names (`CHARACTER VARYING(40 byte)`, `NUMERIC(10,2)`, `CLOB`, `BLOB`, `INTEGER[]`), nullability, primary keys, foreign keys, and serial columns (a `NEXTVAL` default) as auto-increment.
- Left out: KingbaseES's own schemas (`SYS_CATALOG`, `information_schema`, `SYS_TOAST`, `SYS_HM`, `SYSLOGICAL`, `XLOG_RECORD_READ`, `SYSAUDIT`, the temporary `SYS_TEMP_n` and `SYS_TOAST_TEMP_n`), and tables, views and schemas that belong to an extension (from `sys_depend`), such as the `pathman_*` tables that the partitioning extension puts in `PUBLIC`.

## dbt

No dbt profile (`capabilities.dbt: false`). There is no dbt adapter for KingbaseES, and the PostgreSQL adapter does not work with it: `dbt debug` with `dbt-postgres` 1.11 (dbt Core 1.12) passes, because it only connects and runs `select 1`, but `dbt run` stops at its first catalog query (`relation "pg_namespace" does not exist`), since KingbaseES names the catalog `sys_*`.

## Rosetta

No JDBC URL is offered to the Rosetta CLI for KingbaseES.

## Public server

There is no public KingbaseES server to try without signing up. Use the Docker setup in `scripts/live/compose.yml` (profile `kingbase`): a community image of KingbaseES V8R3 (`wephoon/kingbase`) with Kingbase's trial licence (365 days). Its database is created with `--case-insensitive`, and the image's start script needs a small change on the first start (see the compose file).

## Tested

- 28 unit tests for the main half (descriptor, settings, session setup with English messages and the search path, validation, Test Connection with the schema check, errors in English with Chinese server messages, results, client reuse, Stop with `SYS_CANCEL_BACKEND`, several statements, the row cap, the Data tree with its `sys_*` queries and "only this schema", the schema picker, hints) and 5 for the form.
- Live, against **KingbaseES V008R003C002B0320** (Docker, case-insensitive): 13 of 13 checks pass (check data, Test Connection, typed rows with an exact 64-bit id and a timestamp fraction, a notebook cell, an error, the Data tree, the schema picker, type names, keys, a foreign key, a serial column and a view in the Data tree with system schemas and extension tables left out, "only this schema", `CLOB`, `BLOB` and `JSON` values, `DUAL`, `NVL`, `DECODE` and `ROWNUM`, English errors, a wrong login, a missing database and a missing schema, and Stop with the statement gone from `sys_stat_activity`). The catalog queries were also run against a KingbaseES V8R3 database created without `--case-insensitive` (upper-case folding), and as a user who is not a superuser.

## Logo

`assets/logo.svg` is a plain tile with the letters KES, drawn for this extension. It is not Kingbase's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuilds vendor/pg.js from .build/ (needs npm and network)
npm run pack -- kingbase          # from the repository root: builds dist/rosetta-studio.kingbase-<version>.zip
```

## License

The extension is MIT. The bundled `pg` driver and its dependencies are MIT and ISC (`vendor/LICENSES.md`).
