# CedarDB for Rosetta Studio

Adds **CedarDB** as a database connection: a PostgreSQL-compatible database with its own engine (compiled queries, built for mixed transactional and analytical work), from the `cedardb/cedardb` Docker image (Community edition) or a self-managed server.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **CedarDB** | `cedardb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user schema in the Data tree, writes the dbt project's `profiles.yml` (and a macro CedarDB needs for rebuilding table models), and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.cedardb-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick CedarDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The CedarDB server. |
| Port | `5432` |  |
| Database | `postgres` | The Docker image's `CEDAR_DB` (`postgres` if not set). |
| User / Password | `postgres` / empty | The Docker image's `CEDAR_USER` (`postgres` if not set) and `CEDAR_PASSWORD`. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. The Docker image makes a self-signed certificate, so `require` works there; the verify modes need a real certificate. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas. Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## Running CedarDB in Docker

```
docker run -d --name cedardb -p 5432:5432 \
  -e CEDAR_PASSWORD='<at least 8 characters: upper, lower, digit and symbol>' \
  -e MEMORYSIZE=2G \
  cedardb/cedardb:latest
```

- `CEDAR_PASSWORD` must be strong (8 characters with an upper-case letter, a lower-case letter, a digit and a symbol, or 20 characters of two kinds); a weak one stops the container at its first start.
- CedarDB sizes its memory from the computer, not from Docker's `--memory` limit (on a 16 GB computer it takes about 14 GB). Set `MEMORYSIZE` (for example `2G`), or it may be killed when other containers need memory.
- The image listens on `::` (IPv6). On a Docker host without IPv6 the server stops with "unable to create inet socket endpoint"; `scripts/live/compose.yml` in this repository starts it on `0.0.0.0` instead.
- The Community edition is free under CedarDB's terms (`cedardb --license` in the container shows them); it is limited to 64 GB of data.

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
- CedarDB has no adapter of its own, so dbt runs through `dbt-postgres`; `dbt debug`, views, tables, incremental models, seeds, tests and `dbt docs generate` work.
- **Rebuilding a table model.** CedarDB refuses `ALTER TABLE` in a transaction after a statement in it has read or written data ("ALTER TABLE is not supported in a transaction block after other statements have accessed data"). dbt-postgres rebuilds a table model in one transaction (`CREATE TABLE <model>__dbt_tmp AS ...`, then `ALTER TABLE <model> RENAME TO <model>__dbt_backup`), so the second `dbt run` of a table model fails, and so does `--full-refresh` of an incremental model. When a dbt project's connection is set to a CedarDB connection, the extension writes `macros/cedardb_rename_relation.sql` into the project: it overrides `postgres__rename_relation` to commit before the rename, so the rebuild runs, though no longer as one atomic step. A file of that name you wrote yourself is never overwritten; the unchanged file is removed when the project moves to another kind of connection. On a Studio without the dbt extension's project steps, copy the macro from `RENAME_MACRO` in `main.js` into the project's `macros/` folder.
- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine (the v2 engine was not tried here).
- A dbt project that is cloned or imported with a `postgres` profile becomes a CedarDB connection; the password is asked for. (A `postgres` profile is also Studio's own PostgreSQL connection; the CedarDB tile is picked when you add the connection yourself.)

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), so unqualified names find it first, without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text CedarDB sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON, a `vector` as its text (`[1,2,3]`).
- Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; CedarDB answers with SQLSTATE 57014 ("canceled") and the first connection stays open. CedarDB also stops a query when its client goes away.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` (and `pg_attribute` for type sizes) for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial / identity columns. CedarDB answers the same catalog queries as PostgreSQL (`information_schema.columns`, `tables`, `table_constraints`, `key_column_usage`, `referential_constraints`, `schemata`, `pg_namespace`, `pg_class`, `pg_attribute`, `pg_depend`, `format_type`). One difference: its `vector` type is listed with `data_type` `ARRAY` and `udt_name` `vector`, and `format_type` leaves the size out, so the extension reads the size from `atttypmod` (dimensions + 4).
- CedarDB has no `pg_sleep` (or `pg_sleep_for`) and no extensions (`CREATE EXTENSION` is not implemented); `pg_stat_activity` needs the Enterprise edition. Those errors get a line that says so.

## Tested

Against CedarDB v2026-12-02 (reports "PostgreSQL 16.3 compatible", `cedardb/cedardb:latest` Docker image, Community edition, `MEMORYSIZE=2G`), user `postgres`, from Node with the extension's own `main.js`:

- Test Connection, also with `sslmode=require` on the image's self-signed certificate; an unknown table comes back as a clear error.
- Queries: `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `date`, `text[]`, `jsonb`, the `vector` type with a cosine-distance `ORDER BY`; a view; a recursive CTE with a window function.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running cross-join count (`generate_series` 200000 × 200000) after about 1.5 seconds, and the connection keeps working.
- Data tree: primary keys, a foreign key, a serial column, `character varying(20)`, `vector(3)`, a view; the schema picker without system schemas.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (a view and a table model; run twice, the second time with the rename macro; without it the table model fails as described above) and `dbt test`; also a seed, an incremental model and `dbt docs generate`.
- 32 unit tests with a stand-in driver.

Not tested yet: CedarDB's Enterprise edition, a server over the internet with a real certificate, the macro written by Studio itself (the dbt project step was checked with a stand-in for Studio's dbt extension), the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain mark made for this extension (initials on a rounded square), not CedarDB's logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- cedardb     # from the repository root: builds dist/rosetta-studio.cedardb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
