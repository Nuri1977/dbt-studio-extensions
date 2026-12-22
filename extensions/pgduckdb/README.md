# pg_duckdb for Rosetta Studio

Adds **pg_duckdb** as a database connection: PostgreSQL with the `pg_duckdb` extension, which embeds DuckDB's columnar engine in Postgres. It reads Parquet, CSV and JSON files with DuckDB, runs analytical queries on Postgres tables in DuckDB, and keeps DuckDB tables. Use it with the `pgduckdb/pgduckdb` Docker image or any PostgreSQL server that loads pg_duckdb.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **pg_duckdb** | `pgduckdb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**, which also stops a running DuckDB query), shows its tables and views of every user schema in the Data tree (with DuckDB tables and DuckDB types marked), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.pgduckdb-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick pg_duckdb, fill in the form and press **Test Connection**, then **Check pg_duckdb**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The PostgreSQL server with pg_duckdb. |
| Port | `5432` |  |
| Database | `postgres` | The Docker image's `POSTGRES_DB` (`postgres` if not set). pg_duckdb must be created in it (`CREATE EXTENSION pg_duckdb`; the Docker image has it in `postgres`). |
| User / Password | `postgres` / empty | The Docker image's `POSTGRES_USER` and `POSTGRES_PASSWORD`. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas. Unqualified names look here first, and dbt builds models here. |
| Run queries with DuckDB | off | Sets `duckdb.force_execution = true` for the session (as a startup option, no `SET` needed), so queries on Postgres tables run in DuckDB too, which is fast for aggregates over large tables. Off: DuckDB runs only when a query needs it (DuckDB functions, DuckDB tables). The connection list shows `· DuckDB` when it is on. |

- **Test Connection** checks that the server answers and that the database has the pg_duckdb extension; without it the test fails with "Connected, but the database ... has no pg_duckdb extension. Run CREATE EXTENSION pg_duckdb ...".
- **Check pg_duckdb** tells in one line: the pg_duckdb and DuckDB versions, the PostgreSQL version, whether pg_duckdb is in `shared_preload_libraries` (it must be, or DuckDB cannot run), whether this user may run DuckDB (superusers, or members of `duckdb.postgres_role`), whether queries run with DuckDB, and whether MotherDuck is enabled. For example: `pg_duckdb 1.1.0 (DuckDB v1.4.2) on PostgreSQL 17.7 (...); this user may run DuckDB; DuckDB runs when a query needs it; MotherDuck is not enabled.`
- The form shows examples to try in the SQL Editor.

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## DuckDB in the SQL Editor

pg_duckdb is plain SQL, so it runs in the SQL Editor and Notebooks as it is. File paths are read **by the database server** (in Docker: inside the container), not by the computer Studio runs on; an http(s) or s3 URL works where the server can reach it.

```sql
-- Files: SELECT * works; named columns need an alias and r['name'].
SELECT * FROM read_csv('/data/demo/delays.csv');
SELECT r['cause']::text AS cause, avg(r['dep_delay']::int) AS avg_delay
  FROM read_parquet('/data/demo/delays.parquet') r
 GROUP BY 1 ORDER BY 2 DESC;

-- A view over a file, with typed columns, joins Postgres tables like any view.
CREATE VIEW demo.delays AS
SELECT r['flight_id']::bigint AS flight_id, r['dep_delay']::int AS dep_delay
  FROM read_parquet('/data/demo/delays.parquet') r;

-- Any DuckDB SQL.
SELECT * FROM duckdb.query($$ SELECT [1, 2, 3] AS list, {'a': 1} AS struct $$);

-- A DuckDB table: temporary unless MotherDuck is enabled (see below).
CREATE TEMP TABLE stats USING duckdb AS
SELECT airline, count(*) AS flights FROM demo.flights GROUP BY 1;

-- Queries on Postgres tables in DuckDB for this session, without the form option.
SET duckdb.force_execution = true;
```

Things learned on the way (pg_duckdb 1.1.0):

- **DuckDB tables must be temporary** without MotherDuck: `CREATE TABLE ... USING duckdb` fails with "Only TEMP tables are supported in DuckDB if MotherDuck support is not enabled". A temporary DuckDB table lasts as long as the connection. The extension keeps one connection per connection setting for the SQL Editor, Notebooks and the Data tree, so a temporary table made in the SQL Editor shows in the Data tree under `pg_temp` (refresh it) and is reachable as `pg_temp.<name>`; it is gone after five idle minutes or when the extension is switched off.
- With `SELECT *` from a DuckDB function, a bare column name or position cannot be used to sort: `ORDER BY id` fails with 'column "id" does not exist' and `ORDER BY 1` with 'could not identify an ordering operator for type duckdb."row"'. Give the function an alias and use `ORDER BY r['id']`.
- A column read as `r['name']` has the type `duckdb.unresolved_type` until it is cast; inserting it into a typed column needs the cast (`r['id']::int`).
- A query on Postgres tables with "Run queries with DuckDB" on falls back to Postgres (with a server warning, not shown in Studio) when a column has a type DuckDB cannot read (`point`, `tsvector`, `numeric` without precision).
- DuckDB cannot update Postgres tables (`UPDATE ... WHERE id IN (SELECT ... FROM read_parquet(...))` fails), and DuckDB and Postgres tables cannot both be written in one transaction.
- Postgres arrays must be rectangular, so a DuckDB list like `[[1, 2], [3]]` fails; return it as JSON or text.

Each of these errors, and a few more (a user without `duckdb.postgres_role`, a file not found on the server, a DuckDB-only function that needs DuckDB execution, DuckDB inside a function body, MotherDuck not enabled), comes back with the server's message and a line on what to do.

## Data tree

- Tables and views of every user schema from `information_schema`, primary keys, foreign keys and serial / identity columns, and **this session's temporary tables**, shown under the schema `pg_temp`. Other sessions' temporary tables are left out, and so are pg_duckdb's own schema `duckdb` and its tables, and any other schema or table an extension owns.
- Each column of a DuckDB table (table access method `duckdb`, read from `pg_class` and `pg_am`) carries `storage` in its column properties: `duckdb (temporary, this session)`, or `duckdb (MotherDuck)` for a table that is not temporary.
- Tables in a MotherDuck schema (pg_duckdb names them `ddb$<database>$<schema>`) carry `motherduck_schema: <database>.<schema>`.
- Columns of a DuckDB type show the type (`duckdb.row`, `duckdb.unresolved_type`, `duckdb.struct`, `duckdb.map`, `duckdb.union`, `duckdb.json`) and carry `duckdb_type` with a line on what it means. A view made with `SELECT * FROM read_parquet(...)` has one `duckdb.row` column, because its columns are known only when the query runs; a view with `r['name']::type` columns shows them typed.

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
- pg_duckdb is a PostgreSQL extension and has no adapter of its own, so dbt runs through `dbt-postgres`. A model that reads files runs its SELECT in DuckDB by itself. `dbt-postgres` has no profile field for session settings, so **Run queries with DuckDB** does not reach dbt; a model whose SELECT on Postgres tables should run in DuckDB takes a pre-hook. `SET LOCAL` keeps it to that model's transaction:

  ```sql
  -- models/stg_delays.sql (a view over a Parquet file on the server)
  select r['flight_id']::bigint as flight_id, r['dep_delay']::int as dep_delay, r['cause']::text as cause
  from read_parquet('/data/demo/delays.parquet') r
  ```

  ```sql
  -- models/airline_delays.sql (a Postgres table built by DuckDB)
  {{ config(materialized='table', pre_hook="SET LOCAL duckdb.force_execution = true") }}
  select f.airline, count(*) as flights, round(avg(d.dep_delay)::numeric, 1) as avg_dep_delay
  from {{ source('demo', 'flights') }} f
  join {{ ref('stg_delays') }} d on d.flight_id = f.id
  group by f.airline
  ```

- dbt's table materialization makes Postgres (heap) tables. A model **materialized as a DuckDB table** is not possible without MotherDuck (only temporary DuckDB tables, which end with dbt's session), and `dbt-postgres` has no setting for a table access method. With MotherDuck enabled on the server it would need a custom materialization; not tested.
- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine.
- A dbt project that is cloned or imported with a `postgres` profile becomes a pg_duckdb connection with "Run queries with DuckDB" off; the password is asked for. (A `postgres` profile is also Studio's own PostgreSQL connection; the pg_duckdb tile is picked when you add the connection yourself.)

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder. Rosetta reads the catalog, which needs no DuckDB execution.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** and **Check pg_duckdb** always open a fresh connection. A connection the server drops is replaced on the next statement.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), and "Run queries with DuckDB" adds `-c duckdb.force_execution=true`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Values: dates, times, timestamps, intervals, `bigint` and `numeric` come back as the text the server sends: nothing is shifted into the computer's time zone or rounded. DuckDB's `HUGEINT`, `UBIGINT` and `DECIMAL` arrive as `numeric` and stay exact (`170141183460469231731687303715884105727`). Lists arrive as Postgres arrays and show as JSON (`[1,2,3]`, `["a","b"]`, `[[1,2],[3,4]]`); STRUCT and MAP show as DuckDB's text (`{'a': 1, 'b': x}`, `{k=1}`); JSON as JSON; `BLOB` as `\x...` hex. Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; pg_duckdb passes it on to DuckDB ("Executor Error: Query cancelled"), and the extension shows "Query cancelled". The first connection stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.

## Tested

Against pg_duckdb 1.1.0 (DuckDB v1.4.2) on PostgreSQL 17.7 (`pgduckdb/pgduckdb:17-v1.1.0` Docker image, December 2026), user `postgres` (superuser), from Node with the extension's own `main.js` (16 of 16 live tests):

- Test Connection; Check pg_duckdb (versions, loaded, may run DuckDB, the DuckDB option); an unknown table comes back as a clear error.
- Queries: `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `date`, `timestamptz`; a view; the notebook wrapper with `ORDER BY`.
- Files written on the server with `COPY ... TO` (Parquet and CSV): a typed view over `read_parquet`, `SELECT *` from `read_csv`, a `GROUP BY` over `r['name']` columns.
- Run queries with DuckDB: `SHOW duckdb.force_execution` is `on`, `EXPLAIN` shows `DuckDBScan` (and not without the option), values from DuckDB keep their Postgres text, a `point` column falls back to Postgres.
- DuckDB values from `duckdb.query`: HUGEINT, UBIGINT, BIGINT, DECIMAL, lists (nested too), STRUCT, MAP, INTERVAL, TIMESTAMP, DATE, JSON, BLOB, UTINYINT.
- Data tree: a temporary DuckDB table under `pg_temp` with `storage`, a `duckdb.row` view column with `duckdb_type`, no `duckdb` schema; the schema picker without `duckdb` and temporary schemas.
- The hints for: a non-temporary DuckDB table, a file not found, `duckdb.unresolved_type`, the server's alias hint, sorting `SELECT *`, an uneven list, an `UPDATE` with a DuckDB subquery.
- **Stop** ends a DuckDB cross join over `range(100000000000)` after 2 seconds (and a `pg_sleep(20)`), and the connection keeps working.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (a view over a Parquet file and a table built with `SET LOCAL duckdb.force_execution = true`; run twice) and `dbt test` (5 tests) from the `profiles.yml` the extension writes.
- 36 unit tests with a stand-in driver.

Not tested: **MotherDuck** (needs an account and a token: MotherDuck tables and `ddb$` schemas are marked from pg_duckdb's documented naming, untested live; the extension has no MotherDuck token field, because the token belongs on the server, set by `duckdb.enable_motherduck` or a user mapping), a non-superuser with `duckdb.postgres_role` (only the error without it was seen), pg_duckdb over TLS, files over http(s) or s3 (the test server has no internet), the Rosetta CLI itself (only the JDBC URL's form was checked). No free public pg_duckdb server without sign-up was found.

## Logo

`assets/logo.svg` is a plain mark made for this extension (initials on a rounded square), not a project logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- pgduckdb    # from the repository root: builds dist/rosetta-studio.pgduckdb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
