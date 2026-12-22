# OceanBase for Rosetta Studio

Adds **OceanBase** in MySQL mode as a database connection: OceanBase Community Edition (such as the `oceanbase/oceanbase-ce` Docker image), OceanBase Cloud, or a self-managed cluster, directly or through OBProxy.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **OceanBase** | `oceanbase` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-oceanbase`](https://pypi.org/project/dbt-oceanbase/) (`obmysql`), maintained by OceanBase | `jdbc:oceanbase://host:2881/<database>` (OceanBase Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.oceanbase-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-oceanbase`.
3. **Connections → Add**, pick OceanBase, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The OBServer or OBProxy host. |
| Port | `2881` | 2881 for an OBServer, 2883 through OBProxy. |
| User / Password | `root@test` / empty | `user@tenant`, such as `root@test`; through OBProxy also `user@tenant#cluster`. |
| Use TLS | Off | For servers set up with TLS. |
| Database | empty | **List databases** fills a picker (`information_schema`, `mysql`, `oceanbase`, `sys` and the other system databases left out). dbt builds models here. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: obmysql`, `host`, `port`, `user` and `password` as `env_var` references (the password with an empty default), `database`, `schema` (the same database) and `threads: 4`.
- A dbt project that is cloned or imported with an `obmysql` profile becomes an OceanBase connection.

## Rosetta layers

The Rosetta CLI gets `jdbc:oceanbase://<host>:<port>/<database>?useSSL=false` (or `useSSL=true` with `verifyServerCertificate`), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs OceanBase Connector/J (Maven `com.oceanbase:oceanbase-client`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements. Several statements in one run show the last result. Big integers and decimals come back as text, not rounded.
- **Stop** sends `KILL QUERY <connection id>` from a second connection.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema`: tables and views of every user database, with primary and foreign keys.

## Tested

- 24 unit tests with a stand-in driver, including the dbt profile, the JDBC URL and Stop.
- Live, against `oceanbase/oceanbase-ce` (mini mode) in Docker, tenant `test`: 9 of 9 checks pass (Test Connection, typed rows, a notebook cell, an error, the Data tree, the database picker, Stop and `dbt debug`).
- dbt-oceanbase 1.0.1 (dbt-core 1.12.8): `dbt debug`, `dbt run` (a table and a view) and `dbt test` pass.
- No free public OceanBase server was found that works without signing up.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not OceanBase's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- oceanbase         # from the repository root: builds dist/rosetta-studio.oceanbase-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
