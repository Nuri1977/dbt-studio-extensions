# CrateDB for Rosetta Studio

Adds **CrateDB** as a database connection: CrateDB Cloud, a self-hosted CrateDB, or the `crate` Docker image. CrateDB speaks the PostgreSQL wire protocol on port 5432.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **CrateDB** | `cratedb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-cratedb2`](https://pypi.org/project/dbt-cratedb2/) (`cratedb`), maintained by CrateDB | `jdbc:postgresql://host:5432/crate` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.cratedb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-cratedb2`.
3. **Connections → Add**, pick CrateDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | CrateDB Cloud: `<cluster>.<region>.cratedb.net`. |
| Port | `5432` | The PostgreSQL port, not the HTTP port 4200. |
| Database | `crate` | CrateDB has one database, `crate`. |
| User / Password | `crate` / empty | A new node has the superuser `crate` with no password. CrateDB Cloud: `admin` and its password. |
| SSL mode | `disable` | CrateDB Cloud needs `require` or `verify-full`. |
| Schema | `doc` | **List schemas** fills a picker (`sys`, `blob`, `pg_catalog` and `information_schema` left out). Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: cratedb`, host, port, `user` and `pass` as `env_var` references (the password with an empty default), `dbname`, `schema`, `sslmode` and `threads: 4`.
- `dbt-cratedb2` builds on `dbt-postgres` for CrateDB. CrateDB has no transactions: each statement is committed on its own.
- dbt commands work on the **v1** (Python) engine only.
- A dbt project that is cloned or imported with a `cratedb` profile becomes a CrateDB connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes. **Test Connection** always opens a fresh connection.
- Several statements in one run show the last result. `bigint`, `numeric`, dates and timestamps come back as the text the server sends, not rounded or shifted.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself, so sorted results stay sorted.
- The schema is the connection's search path from the start (`-c search_path=<schema>,doc`).
- **Stop**: CrateDB has no `pg_cancel_backend`. Each statement Studio runs carries a short comment tag; Stop finds the statement by its tag in `sys.jobs` and ends it with `KILL '<job id>'` from a second connection. The first connection keeps working.
- The Data tree reads `information_schema`: tables and views of every user schema with their primary keys and generated ids (`gen_random_text_uuid()`). CrateDB has no foreign keys.
- Writes become visible to queries after a refresh (about once a second, or right away with `REFRESH TABLE`).

## Tested

Against CrateDB 6.1.6 (`crate:6.1`, single node, Docker), from Node with the extension's own `main.js` (`tests/live.js`):

- Test Connection, a query with `bigint` 9007199254740993 kept exact, a table with `REFRESH TABLE`, a view, an unknown table error.
- **Stop** ends a running `generate_series` count after about 1.5 seconds (CrateDB reports "Job killed"), and the connection keeps working.
- Data tree with the check table and its primary key; the schema picker.
- dbt-core 1.12.8 with `dbt-cratedb2` 0.1.1: `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 27 unit tests with a stand-in driver.

Not tested yet: CrateDB Cloud and TLS, a multi-node cluster, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is the CrateDB mark as packaged by Simple Icons (CC0). It is CrateDB's trademark and is used only to name the connection.

## Development

```
npm test                       # from this folder: node --test tests/*.test.js
npm run build:vendor           # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- cratedb   # from the repository root: builds dist/rosetta-studio.cratedb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
