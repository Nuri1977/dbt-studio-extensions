# QuestDB for Rosetta Studio

Adds **QuestDB** as a database connection: open source QuestDB, QuestDB Enterprise, or the `questdb/questdb` Docker image. QuestDB speaks the PostgreSQL wire protocol on port 8812.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **QuestDB** | `questdb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | `dbt-questdb` (`questdb`), from QuestDB, for QuestDB Enterprise; not on PyPI | `jdbc:postgresql://host:8812/qdb` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables, views and materialized views in the Data tree with QuestDB's own type names, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.questdb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the `dbt-questdb` wheel. QuestDB gives it to QuestDB Enterprise customers; it is not on PyPI (see [dbt](#dbt)).
3. **Connections → Add**, pick QuestDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | |
| Port | `8812` | The PostgreSQL port, not the HTTP port 9000. |
| Database | `qdb` | QuestDB has one database; it does not check the name. |
| User / Password | `admin` / empty | A new QuestDB has the user `admin` with the password `quest`. |
| SSL mode | `disable` | Open source QuestDB has no TLS. QuestDB Enterprise with TLS: `require` or `verify-full`. |
| dbt port | `9000` | Only for dbt: the port `dbt-questdb` talks to (QuestDB's HTTP port). |

There is no schema field: QuestDB has one schema, `public`. The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: questdb`, `host`, `port` (the dbt port, 9000), `username` and `password` as `env_var` references (the password with an empty default), `schema: public` and `threads: 4`. With an SSL mode other than `disable` it adds `tls: true`, and for `require` also `tls_verify: false`.
- The field names follow QuestDB's documentation of the adapter ("dbt connector" on questdb.com, December 2026): `dbt-questdb` 1.0.0 talks QuestDB's own protocol (QWP) to port 9000, needs dbt Core 1.10.9 or later on the v1 (Python) engine, and is a QuestDB Enterprise feature, shipped as a wheel and not on PyPI.
- **Unverified**: the adapter could not be installed here (`pip install dbt-questdb` finds nothing), so this profile has not been run with `dbt debug` or `dbt run`.
- A dbt project that is cloned or imported with a `questdb` profile becomes a QuestDB connection (its `port` becomes the dbt port; an `addr` list gives the first node); the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes. **Test Connection** always opens a fresh connection.
- Several statements in one run show the last result. `LONG` (bigint), `DECIMAL`, `TIMESTAMP`, `TIMESTAMP_NS` and `DATE` come back as the text QuestDB sends, not rounded or shifted into the computer's time zone.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`). For a `SELECT` or `WITH` query the extension puts the `LIMIT` on the query itself, so sorted results stay sorted. `SHOW TABLES`, a bare table name and queries that already have a `LIMIT` keep the wrapper, which QuestDB answers.
- **Stop** sends the PostgreSQL cancel request (the connection's backend key) from a short second socket. QuestDB ends the statement with "cancelled by user", Studio shows "Query cancelled", and the first connection keeps working. (QuestDB's `query_activity()` with `CANCEL QUERY` was tried first, but `query_activity()` shows a statement without its comments, so a tag comment cannot find it.)
- Errors are QuestDB's own messages, such as `table does not exist [table=nope]`.
- The Data tree reads `information_schema.tables` and, for each table, `table_columns('<table>')`, so the columns show QuestDB's own types (`LONG`, `SYMBOL`, `DOUBLE`, `DECIMAL(10,2)`, `TIMESTAMP`). The designated timestamp shows as `TIMESTAMP (designated)` and is not nullable. Views and materialized views show as views. QuestDB has no primary or foreign keys.
- Rows written to a WAL table (the default) become readable a moment after the insert.

## Tested

Against QuestDB 10.3.0 (`questdb/questdb:latest`, Docker), from Node with the extension's own `main.js` (`tests/live.js`, 11 passed, the dbt check skipped):

- Test Connection; a query on a table with a designated timestamp, with `LONG` 9007199254740993, `DECIMAL(10,2)` 12.50 and a microsecond timestamp kept exact; a view; a notebook cell with an `ORDER BY`; `SHOW TABLES` and a bare table name in a notebook cell; an unknown table error.
- **Stop** ends a running `long_sequence` count (about a minute long without Stop) after 1.5 seconds, and the connection keeps working.
- Data tree with QuestDB's type names, the designated timestamp and the view.
- `SAMPLE BY`, `LATEST ON` and a time interval (`IN '2026-01'`).
- 29 unit tests with a stand-in driver.

Not tested yet: QuestDB Enterprise, TLS (and Stop over TLS), the dbt adapter (not installable here), the Rosetta CLI itself (only the JDBC URL's form was checked). The public QuestDB demo could not be reached from the test machine.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension (a rounded square with a database cylinder and the letters QDB). It is not QuestDB's logo.

## Development

```
npm test                       # from this folder: node --test tests/*.test.js
npm run build:vendor           # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- questdb        # from the repository root: builds dist/rosetta-studio.questdb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
