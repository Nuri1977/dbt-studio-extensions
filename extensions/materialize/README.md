# Materialize for Rosetta Studio

Adds **Materialize** as a database connection: a Materialize Cloud region, a self-managed deployment, or the `materialize/materialized` emulator.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Materialize** | `materialize` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-materialize`](https://pypi.org/project/dbt-materialize/) (`materialize`), maintained by Materialize | `jdbc:postgresql://host:6875/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables, views, materialized views and sources in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.materialize-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-materialize`.
3. **Connections → Add**, pick Materialize, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Materialize Cloud: the region's host from the console's **Connect** page. |
| Port | `6875` | The SQL port. |
| User / Password | `materialize` / empty | Materialize Cloud: your login email and an **app password**. The emulator: `materialize` with no password. |
| Database | `materialize` | |
| Schema | `public` | dbt builds models in this schema. |
| Cluster | `quickstart` | Every statement runs on this cluster. **List clusters** fills a picker with the region's clusters (system clusters left out). |
| SSL mode | Off | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. Materialize Cloud needs `require` or stricter. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: materialize
  host: <host>
  port: 6875
  user: '{{ env_var("db-user-<name>") }}'
  pass: '{{ env_var("db-password-<name>", "") }}'
  dbname: materialize
  schema: public
  cluster: quickstart
  sslmode: disable
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored, and the emulator's user has none; without the default every dbt command stops with "Env var required but not provided".
- dbt-materialize adds the `materialized_view`, `source`, `sink` and `index` materializations. dbt commands work on the **v1** (Python) engine only; the v2 (Rust) engine has no Materialize adapter.
- A dbt project that is cloned or imported with a `materialize` profile becomes a Materialize connection; the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&options=--cluster%3D<cluster>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- The cluster and the schema are startup options of the connection (`--cluster=<cluster> --search_path=<schema>`), so every statement runs there without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text Materialize sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, lists and records as JSON.
- Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; the first one stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `mz_catalog` for the connection's database: tables and sources show as tables, views and materialized views as views. Materialize has no primary or foreign keys.
- `SUBSCRIBE` streams without end and is not meant for the SQL Editor; use `SELECT` (or a materialized view) instead.

## Tested

Against the Materialize emulator v26.54.0 (`materialize/materialized`) with the user `materialize` and no password, from Node with the extension's own `main.js`:

- Test Connection; a closed port comes back as a clear error.
- Queries: `numeric(39,2)`, `date`, `uint8` beyond 2^64 - 1, repeated column names, `CREATE TABLE`, `INSERT`, `CREATE MATERIALIZED VIEW`, a SQL error with its detail.
- The notebook wrapper with `ORDER BY amount DESC`: the rows come back in order.
- **Stop** cancels a running cross join after 1.5 seconds ("Query cancelled"), and the connection keeps working.
- Data tree: a table, a view and two materialized views (shown as views).
- The cluster picker (`materialize:list-clusters`).
- dbt 1.12.8 with `dbt-materialize` 1.9.14: `dbt debug` and `dbt run` (a view and a materialized view model, twice) from the `profiles.yml` the extension writes, with only `db-user-<name>` set, as Studio does for a user without a password.

Not tested yet: Materialize Cloud (TLS, app passwords), sources and sinks from Kafka or Postgres, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.*` is the Materialize logo from the MaterializeInc/materialize repository (its documentation site), resized to 256 pixels. It is the project's trademark and is used only to name the connection.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- materialize # from the repository root: builds dist/rosetta-studio.materialize-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
