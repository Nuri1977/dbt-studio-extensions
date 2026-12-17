# Changelog

## 0.1.0

- pg_duckdb connection (the `pgduckdb/pgduckdb` Docker image, or a self-managed PostgreSQL that loads pg_duckdb): tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection, which also stops a running DuckDB query), Data tree with tables and views of every user schema, primary keys, foreign keys and serial columns.
- Form option **Run queries with DuckDB**: sets `duckdb.force_execution` for the session (a startup option), so queries on Postgres tables run in DuckDB too. Help text with examples (`read_csv`, `read_parquet` with `r['name']`, `CREATE TEMP TABLE ... USING duckdb`, `duckdb.query`).
- **Check pg_duckdb** button: pg_duckdb and DuckDB versions, whether pg_duckdb is loaded, whether this user may run DuckDB (`duckdb.postgres_role`), whether MotherDuck is enabled. Test Connection fails with a clear message when the database has no pg_duckdb extension.
- Data tree: this session's temporary DuckDB tables (under `pg_temp`), DuckDB and MotherDuck tables marked with `storage`, MotherDuck schemas (`ddb$<database>$<schema>`) with `motherduck_schema`, DuckDB types (`duckdb.row`, `duckdb.unresolved_type`, `duckdb.struct`, `duckdb.map`) explained in `duckdb_type`. pg_duckdb's own `duckdb` schema is left out.
- A line on what to do for pg_duckdb's common errors: non-temporary DuckDB tables without MotherDuck, `duckdb.postgres_role`, mixed DuckDB/Postgres writes in one transaction, `duckdb.unresolved_type`, unsupported Postgres types, files not found on the server, sorting `SELECT *` from a DuckDB function, uneven nested lists, DuckDB-only functions, functions, MotherDuck not enabled.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, intervals, `bigint`, `numeric` (DuckDB `HUGEINT`, `UBIGINT` and `DECIMAL`) come back as text; lists as JSON; STRUCT and MAP as DuckDB's text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`); they also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against pg_duckdb 1.1.0 (DuckDB v1.4.2) on PostgreSQL 17.7 (`pgduckdb/pgduckdb:17-v1.1.0` Docker image), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
