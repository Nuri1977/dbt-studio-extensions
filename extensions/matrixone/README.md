# MatrixOne for Rosetta Studio

Adds **MatrixOne** (MatrixOrigin's cloud-native HTAP database) as a database connection: MatrixOne Cloud, a self-managed cluster, or the `matrixorigin/matrixone` Docker image. MatrixOne speaks the MySQL protocol.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **MatrixOne** | `matrixone` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | [`dbt-mysql`](https://pypi.org/project/dbt-mysql/) (`mysql`) plus the two macros in `dbt-macros/` | `jdbc:mysql://host:6001/<database>` (MySQL Connector/J) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables, external tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## What is MatrixOne-specific

- **Accounts (tenants), users and roles.** MatrixOne signs a user in to an account, as `account:user` or `account:user:role` (`#` works in place of `:`). The form has separate **Account**, **User** and **Role** fields and shows the login it will use ("Signs in as acc1:admin:reader"). Empty Account means the `sys` account (the Docker image's only one); a full login typed into User is used as it is. dbt and the Rosetta CLI get the same full login.
- **Check account** button: shows the server release and build, the account, user and role you are signed in as, and the account's snapshots and stages (or that the user may not list them).
- **Data tree:** vector columns show their type and dimension (`vecf32(3)`, `vecf64(128)`); external tables keep the kind `EXTERNAL TABLE` (they open like tables); MatrixOne's hidden `__mo_` tables and columns (parts of vector and full-text indexes, the stand-in primary key) and its system databases (`mo_catalog`, `mo_debug`, `mo_task`, `system`, `system_metrics`, `information_schema`, `mysql`) are left out. Primary keys come from `COLUMN_KEY`, as MatrixOne's `KEY_COLUMN_USAGE` does not list them.
- **AI help text** for the SQL assistant: vector types and functions (`l2_distance`, `cosine_distance`, `cosine_similarity`, `inner_product`, `normalize_l2`, `vector_dims`), nearest-neighbour `ORDER BY ... LIMIT k`, full-text `MATCH ... AGAINST`, snapshots and time travel (`FROM t {snapshot = 'name'}`, `FROM t {as of timestamp '...'}`), external tables and stages.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.matrixone-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-mysql`. Copy the two files in `dbt-macros/` into the project's `macros/` folder (see dbt below).
3. **Connections → Add**, pick MatrixOne, fill in the form and press **Test Connection** (and **Check account** if you like).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | MatrixOne Cloud: the instance host. |
| Port | `6001` | |
| Account | empty | The tenant. Empty is `sys`. |
| User / Password | `root` / empty | The Docker image's login is `root` / `111`. |
| Role | empty | Optional; signs in with that role instead of the user's default. |
| Use TLS | Off | MatrixOne Cloud needs it. |
| Database | empty | **List databases** fills a picker (system databases left out). dbt builds models here. |

The login and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. A wrong account, user or password gets MatrixOne's message plus a hint on the `account:user` form.

## dbt

MatrixOne has no dbt adapter of its own. `dbt-mysql` works with it once two MatrixOne fixes are in the project:

- `profiles.yml` is written from the connection: `type: mysql`, `server`, `port`, `username` and `password` as `env_var` references (the password with an empty default), `schema` (the database), `ssl_disabled` and `threads: 4`.
- dbt-mysql 1.7.0 asks for dbt-core 1.7 (Python 3.8 to 3.11).
- Copy `dbt-macros/matrixone_rename_relation.sql` and `dbt-macros/matrixone_view.sql` into the project's `macros/` folder. Without them `dbt run` fails:
  - dbt-mysql drops the old relation with `drop ... cascade`, which MatrixOne does not accept, and renames tables inside the model's transaction, where MatrixOne allows no DDL but `CREATE` ("Only CREATE of DDL is supported in transactions"). The first macro ends the transaction and drops (without `cascade`) and renames with autocommit on.
  - MatrixOne cannot rename a view ("you should use alter view statement for View"). The second file is a `view` materialization that writes the view in place with `CREATE OR REPLACE VIEW`.
- Tested with views and tables (and re-runs, which replace them); incremental models, seeds and snapshots were **not** tested.
- A dbt project cloned or imported with a `mysql` profile may be matched to Studio's own MySQL connection rather than this one (not tested); if so, add a MatrixOne connection by hand. A login written out in the profile (`acc1:admin:reader`) is split back into Account, User and Role.

## Rosetta layers

The Rosetta CLI gets `jdbc:mysql://<host>:<port>/<database>?sslMode=<mode>` (`DISABLED`, or `REQUIRED` / `VERIFY_IDENTITY` with TLS), with the login and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs MySQL Connector/J in its drivers folder. Not tested with the Rosetta CLI.

## How queries run

- One connection per connection setting, reused between statements. Several statements in one run show the last result. Big integers and decimals come back as text, not rounded; vectors as text such as `[0.9, 0.1, 0.3]`.
- **Stop** sends `KILL QUERY <connection id>` from a second connection.
- MatrixOne may leave a socket open after the client says goodbye; the extension closes it from its side (after at most two seconds), so no connection is left hanging.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.

## Tested

- 28 unit tests with a stand-in driver, including the login, the dbt profile, Check account, the Data tree, the JDBC URL and Stop.
- Live, against MatrixOne v4.2.9 (`matrixorigin/matrixone:latest` in Docker): 13 of 13 checks pass (Test Connection, typed rows, a notebook cell, an error, the Data tree, the database picker, vector search, vector and external-table kinds in the Data tree, Check account, Stop, signing in to a second account as `account:user` and `account:user:role`, and `dbt debug`).
- dbt-mysql 1.7.0 (dbt-core 1.7.20) with the two macros: `dbt debug`, `dbt run` (a view and a table, run twice) and `dbt test` (4 tests) pass, also with a full `account:user:role` login.
- Not tested: MatrixOne Cloud and TLS, the Rosetta CLI, incremental dbt models.
- No free public MatrixOne server was found that works without signing up.

## Logo

`assets/logo.svg` is a neutral mark drawn for this extension. It is not MatrixOne's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- matrixone         # from the repository root: builds dist/rosetta-studio.matrixone-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
