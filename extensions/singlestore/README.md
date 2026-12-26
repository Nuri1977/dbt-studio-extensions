# SingleStore for Rosetta Studio

Adds **SingleStore** (formerly MemSQL) as a database connection: SingleStore Helios (the cloud service), a self-managed SingleStore cluster, or the SingleStore Dev Image for Docker. SingleStore speaks the MySQL protocol.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **SingleStore** | `singlestore` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-singlestore`](https://pypi.org/project/dbt-singlestore/) (`singlestore`), maintained by SingleStore | `jdbc:singlestore://host:3306/<database>` (SingleStore JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.singlestore-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-singlestore`.
3. **Connections → Add**, pick SingleStore, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Helios: the workspace host, `svc-<id>-dml.<region>.svc.singlestore.com`. |
| Port | `3306` | Helios: `3333` (or 3306, as **Connect** shows). |
| User / Password | `root` / empty | Helios: `admin` and the workspace password. The Dev Image: `root` and the password it was started with. |
| Use TLS | Off | Helios needs it. |
| Database | empty | **List databases** fills a picker (`information_schema`, `memsql`, `cluster` and the other system databases left out). dbt builds models here. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: singlestore`, `host`, `port`, `user` and `password` as `env_var` references (the password with an empty default), `database`, `schema` (the same database) and `threads: 4`.
- `dbt-singlestore` (1.10.1 tested) has no TLS setting; Helios connections from dbt may need TLS set on the server side.
- A dbt project that is cloned or imported with a `singlestore` profile becomes a SingleStore connection.

## Rosetta layers

The Rosetta CLI gets `jdbc:singlestore://<host>:<port>/<database>?sslMode=<mode>` (`disable`, or `trust` / `verify-full` with TLS), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the SingleStore JDBC driver (Maven `com.singlestore:singlestore-jdbc-client`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements. Several statements in one run show the last result. Big integers and decimals come back as text, not rounded.
- **Stop** sends `KILL QUERY <connection id>` from a second connection; the first connection stays open.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema`: tables (columnstore and rowstore) and views of every user database. SingleStore has no foreign keys, and its `KEY_COLUMN_USAGE` may not list a primary key, so the primary key columns are also read from `COLUMNS.COLUMN_KEY`.

## Tested

- 23 unit tests with a stand-in driver, including the dbt profile, the JDBC URL, Stop and the primary key fallback.
- `dbt-singlestore` 1.10.1 with dbt-core 1.12.8 was installed to check the profile fields it reads.

- Against the SingleStore Dev Image in Docker (December 2026): `tests/live.js` passed 9 of 9, including Stop and `dbt debug` with dbt-singlestore 1.10.1, and the extension was tried in the Rosetta Studio desktop app (connection test, SQL Editor, Notebook, `dbt debug`; screenshots in `evidence/`).

Not tested yet against Helios. `tests/live.js` runs against the Dev Image (Dev Image, or Helios with `SINGLESTORE_SSL=1` and `SINGLESTORE_PORT=3333`) and includes a Stop test with `SELECT SLEEP(20)`.

## Logo

`assets/logo.svg` is the SingleStore mark as packaged by Simple Icons (CC0). It is SingleStore's trademark and is used only to name the connection.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- singlestore       # from the repository root: builds dist/rosetta-studio.singlestore-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
