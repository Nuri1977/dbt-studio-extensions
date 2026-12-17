# Changelog

## 0.1.0

- ParadeDB connection (the `paradedb/paradedb` Docker image, a self-managed ParadeDB, or PostgreSQL with `pg_search`): tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker, an example BM25 search with `@@@`), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection), Data tree with tables and views of every user schema, primary keys, foreign keys and serial columns.
- Data tree: each column in a BM25 index shows the index (`search_index`) and its tokenizer cast (`search_tokenizer`), for indexes made with `USING paradedb` or the older `USING bm25`. pg_search's schemas (`paradedb`, `pdb`), pg_cron's `cron` and views of extensions in `public` are left out. Vector columns show their size (`vector(768)`).
- A search on a table without a BM25 index gets a line on how to create one.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `bigint` and `numeric` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`); they also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, PostgreSQL JDBC driver).
- Tested against ParadeDB with pg_search 0.28.1 on PostgreSQL 19.0 (`paradedb/paradedb:latest` Docker image), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
