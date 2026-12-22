# H2 Database for Rosetta Studio

Adds **H2 Database 2.x** in server mode as a database connection. H2 is a Java SQL database that usually runs inside a Java application; this extension reaches an H2 **server** (`org.h2.tools.Server`) through the PostgreSQL-compatible port that the server opens with `-pg`.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **H2 Database** | `h2` | H2's PostgreSQL-compatible server (port 5435) with [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23.1, pure JavaScript, bundled | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **H2 SQL** in the SQL Editor and Notebooks (with **Stop**), and shows its schemas, tables, views and columns with keys in the Data tree. No Java is needed on the computer that runs Studio.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.h2-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is bundled; nothing else is installed.
2. **Connections → Add**, pick H2 Database, fill in the form and press **Test Connection**.

## The server

The H2 server must run with its PostgreSQL server on, for example:

```
java -cp h2-2.3.232.jar org.h2.tools.Server -pg -pgAllowOthers -pgPort 5435 -baseDir /data
```

- `-pg` opens the PostgreSQL-compatible port (5435 by default); `-pgAllowOthers` lets other computers connect. The TCP port (`-tcp`, 9092) speaks only H2's own JDBC protocol and is **not** used by this extension.
- `-baseDir` is the folder the paths below are resolved in; a path outside it is refused.
- `-ifNotExists` lets a client create a database by connecting to a path that does not exist yet. Without it, only existing databases open. With it, a typo in the path makes a new empty database, and anyone who can reach the port can create files in the base folder: use it on test servers only.

### Databases this port can open

H2's PostgreSQL server opens every database with `MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH`. Two things follow:

- **Unquoted names fold to lower case** (`SELECT * FROM FLIGHTS` reads the table `flights`); the Data tree shows lower-case names.
- **A database made with H2's defaults (upper-case folding) cannot be opened on this port**: the server drops the connection ("Schema PUBLIC not found" in its log). Create the database through this port, or over JDBC with the same settings, for example `jdbc:h2:/data/demo;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH`.

The server also drops the connection **without a message** when the sign-in fails (wrong user or password, a path outside the base folder, a database that does not exist without `-ifNotExists`). Studio then says what to check; the H2 server's log names the reason.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `5435` | The PostgreSQL port of the H2 server (`-pgPort`). |
| Database path | `~/demo` | What the server opens, as in a JDBC URL after `jdbc:h2:tcp://host/`: `~/demo` (the server user's home folder), `./demo` (the base folder), `demo` (the base folder too, when `-baseDir` is set) or an absolute path. Not a JDBC URL, and no `;KEY=value` settings (the server sets them). |
| User / Password | `sa` / empty | H2's user. User names are not case-sensitive. Stored in Studio's keystore. |
| Schema | empty | Optional. Set with `SET SCHEMA` on each new session, so unqualified names find it first. **List schemas** fills a picker from `INFORMATION_SCHEMA.SCHEMATA`. Names are lower case on this port (`public`). |

There is no TLS: H2's PostgreSQL server has none. Use a private network or an SSH tunnel for a server elsewhere.

## Writing queries

Queries are **H2 SQL**, sent as typed (H2 parses them in its PostgreSQL compatibility mode):

```sql
SELECT carrier, flight_no, origin, dest, departs, delay_minutes FROM flights ORDER BY departs;
SELECT carrier, COUNT(*) AS flights, AVG(delay_minutes) AS avg_delay FROM flights GROUP BY carrier ORDER BY avg_delay DESC;
MERGE INTO flights KEY (flight_id) VALUES (9, 'DL', 'DL1', 'LAX', 'JFK', TIMESTAMP '2026-12-02 07:00:00', 2475, 0, 299.00);
SELECT H2VERSION(), DATABASE_PATH(), SESSION_ID();
SELECT "X" FROM SYSTEM_RANGE(1, 5);
```

- Several statements separated by `;` run in order on one session; the last result is shown.
- `LIMIT n OFFSET m` and `FETCH FIRST n ROWS ONLY`, CTEs (also recursive), window functions, `MERGE INTO`, sequences and identity columns, `ARRAY` and `JSON` work as in H2.
- Built-in functions whose result columns are upper case, such as `SYSTEM_RANGE` (column `X`), need the column quoted (`"X"`), because unquoted names fold to lower case here.
- For metadata, query `INFORMATION_SCHEMA` (`tables`, `columns`, `table_constraints`, `key_column_usage`, `indexes`, `sessions`...). H2's `pg_catalog` is a small imitation for PostgreSQL clients and lacks most of PostgreSQL's catalog.
- Queries go over the simple query protocol (no parameters), which H2's server handles fully.

## Results

- Columns are the query's columns in order, with their PostgreSQL type ids.
- `DATE`, `TIME`, `TIMESTAMP` (with and without time zone), `BIGINT` and `NUMERIC`/`DECIMAL` come back as the text H2 sent (`2026-12-01 08:00:00`, `9007199254740993`, `12.50`), so nothing is shifted into the computer's time zone or rounded.
- Binary values as `\x` hex, arrays as JSON text, `JSON` as its text; other types as H2 sends them.
- **Stop** sends a PostgreSQL cancel request with the session's process id and secret key; H2's PostgreSQL server cancels the running statement ("Query cancelled") and the session stays open. If the statement still runs 2.5 seconds later, Stop calls `CALL CANCEL_SESSION(<id>)` from a second connection (the id is the session's `SESSION_ID()`, read when it opened; it needs an admin user such as `sa`). If even that does not end it, the connection is closed: H2 rolls back what that session had not committed, and the next query opens a new connection. Live, the cancel request alone ended the statement every time.

## Data tree

- Every schema except `information_schema` and `pg_catalog`; its tables and views (from `INFORMATION_SCHEMA.TABLES`), each with its columns (from `INFORMATION_SCHEMA.COLUMNS`): type with length or precision (`character varying(40)`, `numeric(10,2)`, `character varying array`), nullable, identity columns as auto-increment.
- Primary keys and foreign keys from `INFORMATION_SCHEMA.TABLE_CONSTRAINTS`, `KEY_COLUMN_USAGE` and `REFERENTIAL_CONSTRAINTS`.
- The Data tree menu's SQL uses double quotes and `LIMIT`, which H2 understands.

## dbt

There is no dbt adapter for H2: nothing named `dbt-h2` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: this extension connects through the PostgreSQL-compatible port only and does not give the Rosetta CLI an H2 source.

## Public server

There is no public H2 server to try without signing up: H2 is almost always embedded in an application or run privately. Use the Docker setup in `scripts/live/compose.yml` (profile `h2`), which builds a small image from the official `h2` jar on Maven Central.

## Tested

- 25 unit tests with a stand-in for the driver (settings, validation, Test Connection and its errors, rows and types, several statements, the row cap, the cancel request packet, Stop by cancel request, by `CANCEL_SESSION` and by closing, the Data tree, the schema list, hints) and 4 for the form.
- Live, against H2 2.3.232 (`org.h2.tools.Server -tcp -pg -ifNotExists -baseDir /data`, Docker image built on `eclipse-temurin:17-jre`): 14 of 14 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree, the schema list, keys, a foreign key, an identity column, an array and a view in the Data tree, arrays and JSON, a recursive CTE with a window function, several statements, Stop on a long cross-join count, a wrong password, a schema that does not exist).

## Logo

`assets/logo.svg` is a plain tile with the letters H2, drawn for this extension. It is not H2's logo.

## Building the bundled driver

`vendor/pg.js` is the same bundle as the CedarDB extension's. To rebuild it:

```
npm ci --prefix .build && node .build/build.mjs
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- h2                # from the repository root: builds dist/rosetta-studio.h2-<version>.zip
```
