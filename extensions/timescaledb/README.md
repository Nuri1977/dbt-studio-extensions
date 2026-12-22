# TimescaleDB for Rosetta Studio

Adds **TimescaleDB** as a database connection: Tiger Cloud (formerly Timescale Cloud), a self-hosted PostgreSQL with the TimescaleDB extension, or the `timescale/timescaledb` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **TimescaleDB** | `timescaledb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-timescaledb`](https://pypi.org/project/dbt-timescaledb/) (`timescaledb`), community-maintained | `jdbc:postgresql://host:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables (hypertables included) and views (continuous aggregates included) in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.timescaledb-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-timescaledb`.
3. **Connections → Add**, pick TimescaleDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Tiger Cloud: `<service>.<project>.tsdb.cloud.timescale.com`. |
| Port | `5432` | Tiger Cloud: the service port. |
| Database | `postgres` | Tiger Cloud: `tsdb`. |
| User / Password | `postgres` / empty | Tiger Cloud: `tsdbadmin` and its password. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. Tiger Cloud needs `require` or stricter. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas (TimescaleDB's own left out). Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: timescaledb
  host: <host>
  port: 5432
  user: '{{ env_var("db-user-<name>") }}'
  pass: '{{ env_var("db-password-<name>", "") }}'
  dbname: postgres
  schema: public
  sslmode: disable
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default a user with no password would stop every dbt command with "Env var required but not provided".
- `dbt-timescaledb` builds on `dbt-postgres` and adds model settings for hypertables (`time_column_name`, `chunk_time_interval`), continuous aggregates (`materialized='continuous_aggregate'`), compression and retention.
- dbt commands work on the **v1** (Python) engine only; the v2 (Rust) engine has no TimescaleDB adapter. (A `dbt-postgres` profile also works on TimescaleDB, without those settings.)
- A dbt project that is cloned or imported with a `timescaledb` profile becomes a TimescaleDB connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), so unqualified names find it first, without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text TimescaleDB sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON.
- Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; the first connection stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial / identity columns. Hypertables show as tables and continuous aggregates as views; TimescaleDB's own schemas (`_timescaledb_*`, `timescaledb_information`, `timescaledb_experimental`) are left out.
- TimescaleDB's functions (`time_bucket`, `first`, `last`, `locf`, `create_hypertable`, ...) run as written.

## Tested

Against TimescaleDB 2.32.3 on PostgreSQL 17.12 (`timescale/timescaledb`, Docker) with a user that has a password, from Node with the extension's own `main.js`:

- Test Connection; a closed port and a wrong password come back as clear errors.
- Queries: `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `timestamp`, `text[]`, `jsonb`, repeated column names, a hypertable with `create_hypertable`, a continuous aggregate, `time_bucket`, an unknown table error.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `pg_sleep(20)` after about 1.5 seconds, and the connection keeps working.
- Data tree: tables with primary keys and a foreign key, the hypertable as a table, the continuous aggregate as a view, TimescaleDB's internal schemas left out; the schema picker.
- dbt 1.12.8 with `dbt-timescaledb` 1.12.0: `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 27 unit tests with a stand-in driver.

Not tested yet: Tiger Cloud and TLS, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is the Timescale mark as packaged by Simple Icons (CC0). It is Timescale's (Tiger Data's) trademark and is used only to name the connection.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- timescaledb # from the repository root: builds dist/rosetta-studio.timescaledb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
