# Citus for Rosetta Studio

Adds **Citus** as a database connection: distributed PostgreSQL, reached through the coordinator of a self-managed Citus cluster, Azure Cosmos DB for PostgreSQL (managed Citus), or the `citusdata/citus` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Citus** | `citus` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user schema in the Data tree (with the kind of each Citus table: distributed or reference, and its distribution column), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.citus-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick Citus, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The **coordinator** node. Azure Cosmos DB for PostgreSQL: `c-<cluster>.<id>.postgres.cosmos.azure.com`. |
| Port | `5432` |  |
| Database | `postgres` | `citus` on Azure Cosmos DB for PostgreSQL. |
| User / Password | `postgres` / empty | The Docker image: `postgres` and its `POSTGRES_PASSWORD`. Azure Cosmos DB for PostgreSQL: `citus` and the password set for the cluster. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. Azure Cosmos DB for PostgreSQL needs `require` or stricter. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas. Unqualified names look here first, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: postgres
  host: <coordinator host>
  port: 5432
  user: '{{ env_var("db-user-<name>") }}'
  pass: '{{ env_var("db-password-<name>", "") }}'
  dbname: postgres
  schema: public
  sslmode: disable
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default a user with no password would stop every dbt command with "Env var required but not provided".
- Citus is PostgreSQL with an extension, so dbt runs through `dbt-postgres` against the coordinator; there is no separate Citus adapter. Models are built as ordinary tables; to make one a distributed or reference table, add a post-hook:

  ```sql
  {{ config(
      materialized='table',
      post_hook="SELECT create_distributed_table('{{ this }}', 'customer_id', colocate_with => 'studio_demo.orders')"
  ) }}
  ```

  `create_reference_table('{{ this }}')` makes a small table a copy on every node. A rebuild drops and recreates the table, and the post-hook distributes it again.
- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine.
- A dbt project that is cloned or imported with a `postgres` profile becomes a Citus connection; the password is asked for. (A `postgres` profile is also Studio's own PostgreSQL connection; the Citus tile is picked when you add the connection yourself.)

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), so unqualified names find it first, without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text the server sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON.
- Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; the coordinator cancels the statement on the workers too, and the first connection stays open. (Citus adds `pg_cancel_backend(bigint)` for its global process ids, so the extension calls the `integer` one.)
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial / identity columns. Citus's own schemas (`citus`, `citus_internal`, `columnar`, `columnar_internal`) and the views it adds to `public` (`citus_tables`, `citus_schemas`) are left out, and so are shards (Citus hides them from client sessions).
- Each column of a Citus table carries `citus_table_type` (`distributed`, `reference` or `local`) in its column properties, the distribution column also `distribution_column: true`, and distributed tables their `colocation_id`. They are read from `pg_dist_partition`; on a database without the citus extension the Data tree shows plain tables.

## Tested

Against Citus 13.0 on PostgreSQL 17.2 (`citusdata/citus:13.0` Docker image, one node that is coordinator and worker) with the user `postgres`, from Node with the extension's own `main.js`:

- Test Connection; an unknown table comes back as a clear error.
- A distributed table (`create_distributed_table`, 32 shards) and a reference table (`create_reference_table`): queries over the shards with `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `date`; a view over the distributed table.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `pg_sleep(20)`, and a `pg_sleep` across the shards of the distributed table, after about 1.5 seconds, and the connection keeps working.
- Data tree: the distributed table with its distribution column and colocation group, the reference table, a view; no Citus schemas, views or shards; the schema picker without Citus schemas.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (a table model turned into a distributed table colocated with its source by a post-hook, and a view; run twice) and `dbt test` from the `profiles.yml` the extension writes.
- 28 unit tests with a stand-in driver.

Not tested yet: a cluster with separate worker nodes, Azure Cosmos DB for PostgreSQL and TLS, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain mark made for this extension (the initials on a rounded square), not Citus's logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- citus       # from the repository root: builds dist/rosetta-studio.citus-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
