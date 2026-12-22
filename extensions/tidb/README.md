# TiDB for Rosetta Studio

Adds **TiDB** (PingCAP's distributed SQL database) as a database connection: TiDB Cloud, a self-managed TiDB cluster, or the `pingcap/tidb` Docker image. TiDB speaks the MySQL protocol.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **TiDB** | `tidb` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-tidb`](https://pypi.org/project/dbt-tidb/) (`tidb`), maintained by PingCAP | `jdbc:mysql://host:4000/<database>` (MySQL Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.tidb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-tidb`.
3. **Connections → Add**, pick TiDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | TiDB Cloud: the cluster host, such as `gateway01.<region>.prod.aws.tidbcloud.com`. |
| Port | `4000` | TiDB Cloud uses 4000 too. |
| User / Password | `root` / empty | TiDB Cloud: `<prefix>.root` and the cluster password. |
| Use TLS | Off | TiDB Cloud needs it. |
| Database | empty | **List databases** fills a picker (`INFORMATION_SCHEMA`, `METRICS_SCHEMA`, `PERFORMANCE_SCHEMA`, `mysql`, `sys` and `lightning_task_info` left out). dbt builds models here. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: tidb`, `server`, `port`, `username` and `password` as `env_var` references (the password with an empty default), `schema` (the database) and `threads: 4`. No `database` is written: dbt-tidb refuses one that differs from the schema.
- dbt-tidb 1.6.4 pins dbt-core 1.6, so install it in its own Python environment (Python 3.11 worked; newer Pythons fail to resolve its dependencies).
- A dbt project that is cloned or imported with a `tidb` profile becomes a TiDB connection.

## Rosetta layers

The Rosetta CLI gets `jdbc:mysql://<host>:<port>/<database>?sslMode=<mode>` (`DISABLED`, or `REQUIRED` / `VERIFY_IDENTITY` with TLS), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs MySQL Connector/J in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements. Several statements in one run show the last result. Big integers and decimals come back as text, not rounded.
- **Stop** sends `KILL QUERY <connection id>` from a second connection. TiDB ends a stopped `SLEEP()` with a normal result, so the extension still reports it as cancelled.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema`: tables and views of every user database, with primary and foreign keys.

## Tested

- 24 unit tests with a stand-in driver, including the dbt profile, the JDBC URL and Stop.
- Live, against `pingcap/tidb:v8.5.1` in Docker: 9 of 9 checks pass (Test Connection, typed rows, a notebook cell, an error, the Data tree, the database picker, Stop and `dbt debug`).
- dbt-tidb 1.6.4 (dbt-core 1.6.19): `dbt debug`, `dbt run` (a table and a view) and `dbt test` pass.
- No free public TiDB server was found that works without signing up.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not TiDB's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- tidb              # from the repository root: builds dist/rosetta-studio.tidb-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
