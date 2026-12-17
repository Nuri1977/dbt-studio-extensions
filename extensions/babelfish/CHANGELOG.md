# Changelog

## 0.1.0

- Babelfish for PostgreSQL connection (Docker, self-built, Babelfish on Amazon Aurora PostgreSQL) on both of its ports: the TDS port (T-SQL) and the PostgreSQL port. Tile, form (host, TDS port, PostgreSQL port, user, password, T-SQL database and schema with "List databases" and "List schemas" pickers, query language, TLS on TDS, PostgreSQL database, migration mode, PostgreSQL schema, SSL mode), Test Connection and "Check server" (Babelfish version, migration mode and whether the PostgreSQL port answers).
- The T-SQL to PostgreSQL schema map from the server (`sys.babelfish_namespace_ext`), with Babelfish's naming rule as fallback: multi-db `demo.dbo` is `demo_dbo`, single-db keeps `dbo`.
- SQL Editor and Notebooks: T-SQL over TDS by default, or PostgreSQL as the connection's default; a first line `-- babelfish: postgres` / `-- babelfish: tsql` picks the other port for one statement. Notebook row caps in each dialect (TOP / OFFSET-FETCH, LIMIT).
- Stop that ends the statement in the server: Babelfish ignores a TDS cancel (the statement runs on), so Stop cancels the session's backend (`@@SPID`) with `pg_cancel_backend` through the PostgreSQL port, falls back to `KILL` over TDS, then to a TDS cancel. PostgreSQL statements: `pg_cancel_backend` from a second connection.
- Hints for T-SQL that Babelfish does not support (MERGE, WAITFOR, PARSE, FOR XML EXPLICIT, full-text, geography, hierarchyid, columnstore and others), the `sp_babelfish_configure` command for escape hatches, and TLS and linked-server messages.
- Data tree from the T-SQL catalog (schemas, tables, views, columns, primary and foreign keys, identity), each column marked with its PostgreSQL schema; tables made on the PostgreSQL port (dbt models), which T-SQL can query but does not list, are added and marked.
- dbt support: `dbt-postgres` (`type: postgres`) on the PostgreSQL port, in the Babelfish database and the mapped schema. `postgres` is a built-in adapter of the v2 (Rust) engine (not tried with it).
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver, mapped schema as currentSchema).
- Drivers bundled: `mssql` 12.8.4 (tedious) and `pg` 8.23.1.
- Tested against Babelfish 6.1.0 on PostgreSQL 18.4 (`jonathanpotts/babelfishpg` Docker image, multi-db and single-db), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
