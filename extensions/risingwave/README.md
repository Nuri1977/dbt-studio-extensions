# RisingWave for Rosetta Studio

Adds **RisingWave** as a database connection: RisingWave Cloud, a self-hosted RisingWave, or the `risingwavelabs/risingwave` Docker image (single node). RisingWave is a streaming database that speaks the PostgreSQL protocol.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **RisingWave** | `risingwave` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-risingwave`](https://pypi.org/project/dbt-risingwave/) (`risingwave`), maintained by RisingWave Labs | `jdbc:postgresql://host:4566/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.risingwave-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-risingwave`.
3. **Connections → Add**, pick RisingWave, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | RisingWave Cloud: the cluster host from **Connect**. |
| Port | `4566` | RisingWave's frontend port. |
| Database | `dev` |  |
| User / Password | `root` / empty | RisingWave Cloud: the database user and password you created. |
| SSL mode | `disable` | RisingWave Cloud needs `require` or stricter. |
| Schema | `public` | **List schemas** fills a picker (`rw_catalog` and the system schemas left out). Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: risingwave`, host, port, `user` and `pass` as `env_var` references (the password with an empty default), `dbname`, `schema`, `sslmode` and `threads: 4`.
- `dbt-risingwave` adds the materializations RisingWave needs: `materialized_view`, `source`, `sink`, `table_with_connector` and `index`, besides `table` and `view`.
- dbt commands work on the **v1** (Python) engine only.
- A dbt project that is cloned or imported with a `risingwave` profile becomes a RisingWave connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes. **Test Connection** always opens a fresh connection.
- Several statements in one run show the last result. `bigint`, `numeric`, dates and timestamps come back as the text the server sends, not rounded or shifted.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself, so sorted results stay sorted.
- The schema is set with `SET search_path` right after connecting (RisingWave does not take it as a startup option).
- **Stop** finds the session in `SHOW PROCESSLIST` and ends its statement with `KILL '<worker:session>'` from a second connection (`pg_cancel_backend` does not stop a RisingWave statement).
- The Data tree reads `information_schema` and `rw_catalog`: tables, views and materialized views with their primary keys. RisingWave has no foreign keys.

## Tested

Against RisingWave v3.0.6 (`risingwavelabs/risingwave`, single node, Docker), from Node with the extension's own `main.js` (`tests/live.js`):

- Test Connection, a query with `bigint` 9007199254740993 kept exact and `numeric`, a table and a materialized view, an unknown table error.
- **Stop** ends a running `pg_sleep(20)` after about 1.5 seconds, and the connection keeps working.
- Data tree with the check table and its primary key; the schema picker.
- dbt-core 1.12.8 with `dbt-risingwave` 1.12.3: `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 27 unit tests with a stand-in driver.

Not tested yet: RisingWave Cloud and TLS, sources and sinks, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain "RW" lettermark drawn for this extension, not RisingWave's logo.

## Development

```
npm test                       # from this folder: node --test tests/*.test.js
npm run build:vendor           # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- risingwave   # from the repository root: builds dist/rosetta-studio.risingwave-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
