# AlloyDB Omni for Rosetta Studio

Adds **AlloyDB** as a database connection: AlloyDB Omni (Google's downloadable AlloyDB, for example the `google/alloydbomni` Docker image) and AlloyDB for PostgreSQL on Google Cloud, over the instance's public IP or through the AlloyDB Auth Proxy.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **AlloyDB Omni** | `alloydb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user schema in the Data tree (vector columns with their size), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.alloydb-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick AlloyDB Omni, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | AlloyDB Omni or Docker: `localhost`. Google Cloud: the instance's public IP, or `127.0.0.1` with the AlloyDB Auth Proxy running on this computer. |
| Port | `5432` | Also the Auth Proxy's default port. |
| Database | `postgres` |  |
| User / Password | `postgres` / empty | The Docker image: `postgres` and its `POSTGRES_PASSWORD`. Google Cloud: `postgres` or a database user created on the cluster, with its password. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. A Google Cloud public IP takes `require` or stricter; the Auth Proxy encrypts on its own, so use `disable` with it. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas. Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

With the Auth Proxy's `--auto-iam-authn`, the proxy signs in with Google IAM, and the form takes the IAM user name with an empty password (not tested here). When a Google Cloud instance refuses an unencrypted connection ("no pg_hba.conf entry ... no encryption"), the error says to set SSL mode to `require`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: postgres
  host: <host>
  port: 5432
  user: '{{ env_var("db-user-<name>") }}'
  pass: '{{ env_var("db-password-<name>", "") }}'
  dbname: postgres
  schema: public
  sslmode: disable
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default a user with no password would stop every dbt command with "Env var required but not provided".
- AlloyDB is PostgreSQL-compatible and has no adapter of its own, so dbt runs through `dbt-postgres`. AlloyDB features go in as SQL: for example a post-hook `SELECT google_columnar_engine_add('{{ this }}')` puts a model in the columnar engine, and `vector(n)` columns and ScaNN indexes are plain DDL.
- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine.
- A dbt project that is cloned or imported with a `postgres` profile becomes an AlloyDB connection; the password is asked for. (A `postgres` profile is also Studio's own PostgreSQL connection; the AlloyDB tile is picked when you add the connection yourself.)

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder. (Google's AlloyDB Java connector is a socket factory for the same driver, for IAM sign-in without the Auth Proxy; it is not set up by Studio.)

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), so unqualified names find it first, without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text AlloyDB sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON; a `vector` comes back as its text (`[1,2,3]`).
- Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; the first connection stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial / identity columns; extension types with their modifier (`vector(768)`). Left out: the schemas of `google_ml_integration` (`google_ml` and `ai`), other `google_*` and `alloydb*` schemas, any schema an extension owns, and the system views AlloyDB's extensions add to `public` (`g_columnar_*`, `google_db_advisor_*`, `pg_stat_ann_*`, `hypopg_list_indexes`).

## Tested

Against AlloyDB Omni on PostgreSQL 16.14 (`google/alloydbomni:latest` Docker image, build `alloydb_omni_pg16_20260912`, only `POSTGRES_PASSWORD` set) with the user `postgres`, from Node with the extension's own `main.js`:

- Test Connection; an unknown table comes back as a clear error.
- Queries: `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `date`; a view.
- pgvector and ScaNN: a `vector(3)` table with a ScaNN index (`alloydb_scann`), and a cosine-distance search over it.
- The extensions `google_columnar_engine`, `google_ml_integration`, `vector` and `alloydb_scann` are present.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `pg_sleep(20)` after about 1.5 seconds, and the connection keeps working.
- Data tree: tables with primary keys, the vector column as `vector(3)`, a view; no `google_ml` / `ai` schemas and no `g_columnar_*` or `google_db_advisor_*` views; the schema picker without them.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (a table and a view model) and `dbt test` from the `profiles.yml` the extension writes.
- 27 unit tests with a stand-in driver.

Not tested yet: AlloyDB for PostgreSQL on Google Cloud (public IP, TLS, Auth Proxy, IAM sign-in), the columnar engine switched on (it is off in the Docker image and needs a restart with `google_columnar_engine.enabled=on`), model calls through `google_ml_integration` (they need a model endpoint), the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain mark made for this extension (initials on a rounded square), not Google's AlloyDB logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- alloydb     # from the repository root: builds dist/rosetta-studio.alloydb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
