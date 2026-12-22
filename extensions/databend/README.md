# Databend for Rosetta Studio

Adds **Databend** (an open source cloud data warehouse) as a database connection: Databend Cloud, or a self-hosted Databend such as the `datafuselabs/databend` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Databend** | `databend` | Databend's HTTP query API (`/v1/query`), with Node's `http` and `https` | [`dbt-databend-cloud`](https://pypi.org/project/dbt-databend-cloud/) (`databend`), maintained by Databend Labs | `jdbc:databend://host:8000/<database>` (Databend JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.databend-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to Databend with Node's own `http` and `https`.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-databend-cloud`.
3. **Connections → Add**, pick Databend, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Databend Cloud: the warehouse host from **Connect**, such as `<tenant>--<warehouse>.gw.<region>.default.databend.com`. |
| Port | `8000` | 443 on Databend Cloud. Ticking **Use HTTPS** switches 8000 to 443 and back. |
| User / Password | `databend` / empty | Databend Cloud: `cloudapp` and the warehouse password. Docker: the `QUERY_DEFAULT_USER` and `QUERY_DEFAULT_PASSWORD` it was started with. |
| Use HTTPS | Off | Databend Cloud needs it. |
| Database | empty | **List databases** fills a picker (`system`, `information_schema` and `system_history` left out). Databend has no schemas inside a database, so dbt builds models here. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: databend`, `host`, `port`, `username` and `password` as `env_var` references (the password with an empty default), `schema` (the database), `secure` and `threads: 4`.
- dbt-databend-cloud 1.8.1 imports `pkg_resources`, so its Python environment also needs `setuptools` below 80 (`pip install "setuptools<80"`). Without it, `dbt --version` does not list the adapter.
- A dbt project that is cloned or imported with a `databend` profile becomes a Databend connection.

## Rosetta layers

The Rosetta CLI gets `jdbc:databend://<host>:<port>/<database>?ssl=<true|false>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the Databend JDBC driver (Maven `com.databend:databend-jdbc`) in its drivers folder.

## How queries run

- Each statement is one request to `/v1/query`, and the extension follows the result pages Databend names. Several statements in one run are sent one after another, and the session (with the database after a `USE`) carries from each to the next. The last result is shown.
- Databend sends values as text. Whole numbers that fit in a JavaScript number become numbers; bigger ones, decimals, dates and times stay as text, so nothing is rounded.
- **Stop** asks Databend to kill the running statement (its kill page) and drops the request.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema`: tables and views of every user database. Databend has no primary or foreign keys.

## Tested

- 28 unit tests with a stand-in for the HTTP API, including pages, sessions across statements, the dbt profile, the JDBC URL and Stop.
- Live, against `datafuselabs/databend` in Docker: 9 of 9 checks pass (Test Connection, typed rows, a notebook cell, an error, the Data tree, the database picker, Stop and `dbt debug`).
- dbt-databend-cloud 1.8.1 (dbt-core 1.12.8): `dbt debug`, `dbt run` (a table and a view) and `dbt test` pass.
- Not tested against Databend Cloud, which needs an account. No free public Databend server was found that works without signing up.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not Databend's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- databend          # from the repository root: builds dist/rosetta-studio.databend-<version>.zip
```
