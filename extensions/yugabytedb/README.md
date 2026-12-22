# YugabyteDB for Rosetta Studio

Adds **YugabyteDB** as a database connection: the YSQL API of YugabyteDB Aeon, a self-managed cluster, or the `yugabytedb/yugabyte` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **YugabyteDB** | `yugabytedb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:5433/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user schema in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.yugabytedb-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick YugabyteDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | YugabyteDB Aeon: the cluster host. |
| Port | `5433` | The YSQL port. |
| Database | `yugabyte` |  |
| User / Password | `yugabyte` / empty | A local node: `yugabyte` with no password. YugabyteDB Aeon: the admin user it created. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. YugabyteDB Aeon needs `require` or stricter. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas. Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: postgres
  host: <host>
  port: 5433
  user: '{{ env_var("db-user-<name>") }}'
  pass: '{{ env_var("db-password-<name>", "") }}'
  dbname: yugabyte
  schema: public
  sslmode: disable
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default a user with no password would stop every dbt command with "Env var required but not provided".
- YugabyteDB documents `dbt-postgres` for YSQL; there is no separate YugabyteDB adapter.
- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine.
- A dbt project that is cloned or imported with a `postgres` profile becomes a YugabyteDB connection; the password is asked for. (A `postgres` profile is also Studio's own PostgreSQL connection; the YugabyteDB tile is picked when you add the connection yourself.)

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder. YugabyteDB's own smart driver takes the same URL with `jdbc:yugabytedb://`.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), so unqualified names find it first, without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text YugabyteDB sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON.
- Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; the first connection stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial / identity columns.

## Tested

Against YugabyteDB 2026.1.3.2 (PostgreSQL 15.12 compatible, `yugabytedb/yugabyte` Docker image) with the user `yugabyte` and no password, from Node with the extension's own `main.js`:

- Test Connection; a closed port and an unknown user come back as clear errors.
- Queries: `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `timestamp`, `text[]`, `jsonb`, repeated column names, `CREATE TABLE`, `INSERT`, an unknown table error.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `pg_sleep(20)` after about 1.5 seconds, and the connection keeps working.
- Data tree: tables with primary keys and a foreign key, a view; the schema picker.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 27 unit tests with a stand-in driver.

Not tested yet: YugabyteDB Aeon and TLS, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is the YugabyteDB mark as packaged by devicon (MIT). It is Yugabyte's trademark and is used only to name the connection.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- yugabytedb # from the repository root: builds dist/rosetta-studio.yugabytedb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
