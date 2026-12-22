# Greenplum for Rosetta Studio

Adds **Greenplum** as a database connection: a Greenplum 6 or 7 cluster (or its open-source successor Apache Cloudberry), or a Greenplum Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Greenplum** | `greenplum` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-greenplum`](https://pypi.org/project/dbt-greenplum/) (`greenplum`), community-maintained | `jdbc:postgresql://host:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.greenplum-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-greenplum`.
3. **Connections → Add**, pick Greenplum, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The coordinator (master) host. |
| Port | `5432` |  |
| Database | `postgres` |  |
| User / Password | `gpadmin` / empty | `gpadmin` is the cluster owner on most installs. |
| SSL mode | `disable` | As in libpq: `disable`, `require`, `verify-ca`, `verify-full`. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas (Greenplum's own, such as `gp_toolkit`, left out). Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: greenplum`, host, port, `user` and `pass` as `env_var` references (the password with an empty default), `dbname`, `schema`, `sslmode` and `threads: 4`.
- `dbt-greenplum` builds on `dbt-postgres` and adds model settings for distribution (`distributed_by`, `distributed_replicated`), append-optimized and columnar storage (`appendoptimized`, `orientation`, `compresstype`) and partitions.
- dbt-greenplum 1.5.0 needs dbt-core 1.5 (its own virtualenv); on Python 3.13 it also needs `setuptools<75`.
- dbt commands work on the **v1** (Python) engine only.
- A dbt project that is cloned or imported with a `greenplum` profile becomes a Greenplum connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes. **Test Connection** always opens a fresh connection.
- Several statements in one run show the last result. `bigint`, `numeric`, dates and timestamps come back as the text the server sends, not rounded or shifted.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself, so sorted results stay sorted.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection; the first connection stays open.
- The Data tree reads `information_schema`: tables and views of every user schema, primary keys and foreign keys. Greenplum's own schemas (`gp_toolkit`, `pg_aoseg`, `pg_bitmapindex`, `pg_ext_aux`) are left out.
- Greenplum DDL runs as written: `DISTRIBUTED BY (...)`, `DISTRIBUTED RANDOMLY`, `WITH (appendoptimized=true, orientation=column)`.

## Tested

Against Greenplum 6.27.1 (`woblerr/greenplum` Docker image, single node), from Node with the extension's own `main.js` (`tests/live.js`):

- Test Connection, a query with `bigint` 9007199254740993 kept exact and `numeric(10,2)`, a `DISTRIBUTED BY` table and a view, an unknown table error.
- **Stop** ends a running `pg_sleep(20)` after about 1.5 seconds, and the connection keeps working.
- Data tree with the check table and its primary key; the schema picker.
- dbt-core 1.5.12 with `dbt-greenplum` 1.5.0: `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 27 unit tests with a stand-in driver.

Not tested yet: a multi-segment cluster, TLS, Greenplum 7 and Apache Cloudberry, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain "GP" lettermark drawn for this extension, not Greenplum's logo.

## Development

```
npm test                       # from this folder: node --test tests/*.test.js
npm run build:vendor           # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- greenplum   # from the repository root: builds dist/rosetta-studio.greenplum-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
