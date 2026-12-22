# ParadeDB for Rosetta Studio

Adds **ParadeDB** as a database connection: PostgreSQL with the `pg_search` extension (BM25 full-text search built on Tantivy) and `pgvector`, from the `paradedb/paradedb` Docker image, a self-managed ParadeDB, or any PostgreSQL server with `pg_search` installed.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **ParadeDB** | `paradedb` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user schema in the Data tree (with the BM25 search index of each indexed column, and its tokenizer), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.paradedb-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick ParadeDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The ParadeDB server. |
| Port | `5432` |  |
| Database | `postgres` | The Docker image's `POSTGRES_DB` (`postgres` if not set). |
| User / Password | `postgres` / empty | The Docker image's `POSTGRES_USER` and `POSTGRES_PASSWORD`. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas. Unqualified names look here first, and dbt builds models here. |

The form also shows an example of a search: `CREATE INDEX items_search ON items USING paradedb (id, description)`, then `SELECT id, description, pdb.score(id) AS score FROM items WHERE description @@@ 'running shoes' ORDER BY score DESC LIMIT 10`.

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## Search in the SQL Editor

ParadeDB search is plain SQL, so it runs in the SQL Editor and Notebooks as it is:

```sql
-- One BM25 index per table; a tokenizer is a cast on the field.
CREATE INDEX flights_search ON demo.flights
  USING paradedb (flight_id, (notes::pdb.simple('stemmer=english')), carrier, origin, dest);

SELECT flight_no, notes, pdb.score(flight_id) AS score
  FROM demo.flights
 WHERE notes @@@ 'delay weather'          -- query string
 ORDER BY score DESC
 LIMIT 10;
```

The other operators: `|||` (any of the terms), `&&&` (all of them), `###` (phrase), `===` (exact term). `pdb.snippet(notes)` highlights the matches. The older form `USING bm25 (...) WITH (key_field = 'id')` and the `paradedb.*` functions still work; pg_search 0.28 warns that they are deprecated.

A search on a table without a BM25 index fails with "`<table>` does not contain a `USING paradedb` index"; the extension adds a line on how to create one.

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
- ParadeDB is PostgreSQL with extensions and has no adapter of its own, so dbt runs through `dbt-postgres`. A table model gets a BM25 index with a post-hook. Leave the index unnamed: dbt renames the old table to `<model>__dbt_backup` before it drops it, and its index keeps its name until then, so a fixed name clashes on the second run.

  ```sql
  {{ config(
      materialized='table',
      post_hook="CREATE INDEX ON {{ this }} USING paradedb (flight_id, notes, carrier)"
  ) }}
  ```

- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine.
- A dbt project that is cloned or imported with a `postgres` profile becomes a ParadeDB connection; the password is asked for. (A `postgres` profile is also Studio's own PostgreSQL connection; the ParadeDB tile is picked when you add the connection yourself.)

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`) in its drivers folder.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), so unqualified names find it first, without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text ParadeDB sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON; a `vector` comes back as its text (`[1,2,3]`).
- Repeated column names get `_2`, `_3`.
- **Stop** sends `pg_cancel_backend(<backend>)` from a second connection, as psql does on Ctrl+C; the first connection stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial / identity columns; extension types with their modifier (`vector(768)`). Left out: pg_search's schemas `paradedb` and `pdb`, pg_cron's `cron`, any other schema an extension owns, and views an extension adds to `public` (`pg_stat_statements`).
- Each column in a BM25 index carries `search_index: <index name>` in its column properties (`<index name> (bm25)` for an index made with the older access method name), and `search_tokenizer` when the index casts it to a tokenizer (`pdb.simple('stemmer=english')`). They are read from `pg_index` and `pg_am` (access methods `paradedb` and `bm25`); on a server without pg_search the Data tree shows plain tables.

## Tested

Against ParadeDB with pg_search 0.28.1 on PostgreSQL 19.0 (`paradedb/paradedb:latest` Docker image, December 2026, with `pg_search`, `vector` 0.8.7, `pg_cron` and `pg_stat_statements`), user `postgres`, from Node with the extension's own `main.js`:

- Test Connection; an unknown table comes back as a clear error.
- Queries: `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `date`; a view.
- BM25: an index with a stemmer tokenizer; `@@@` ranked by `pdb.score`, `&&&`, `|||`, `pdb.snippet`, search with a filter and `GROUP BY`; the hint for a search on a table without an index.
- pgvector: a cosine-distance search on a `vector(3)` column.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `pg_sleep(20)` after about 1.5 seconds, and the connection keeps working.
- Data tree: the BM25 index and tokenizer on the indexed columns, the vector column as `vector(3)`, a view; no `paradedb`, `pdb` or `cron` schemas and no `pg_stat_statements` view; the schema picker without them.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (a table model with a BM25 index added by a post-hook, and a table built from it; run twice) and `dbt test` from the `profiles.yml` the extension writes.
- 31 unit tests with a stand-in driver.

Found on the way: a BM25 index cannot take a `char(n)` column ("invalid postgres oid passed to search index schema: BuiltIn(BPCHAROID)"); use `varchar` or `text`.

Not tested yet: ParadeDB over TLS, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain mark made for this extension (initials on a rounded square), not ParadeDB's logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- paradedb    # from the repository root: builds dist/rosetta-studio.paradedb-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
