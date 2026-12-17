# Changelog

## 0.1.0

- openGauss connection (a self-managed server or the `opengauss/opengauss` Docker image): tile, form (host, port, database, user, password, SSL mode, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop (`pg_cancel_backend` from a second connection, with the session's 64-bit `pg_backend_pid()`), Data tree with tables and views of every user schema, primary keys, foreign keys and serial columns.
- openGauss's own password logins in the bundled driver: SHA256 (with the server's signature checked first), SM3 and MD5_SHA256, besides md5. A default openGauss server needs no change. A wrong password is refused before anything is sent.
- Data tree: column-store tables (`orientation`, `compression`), partitioned and subpartitioned tables and Ustore tables are marked on their columns. openGauss's schemas (`dbe_*`, `db4ai`, `blockchain`, `snapshot`, ...) are left out.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js` with two hooks added at build time, and `vendor/opengauss-auth.js`. Dates, timestamps, `bigint` and `numeric` come back as text.
- Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- dbt support: `dbt-postgres` profiles (`type: postgres`); the dbt user needs a password stored as md5 too (psycopg2's libpq). They also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:opengauss://`, openGauss JDBC driver).
- Tested against openGauss Lite 7.0.0-RC3 (`opengauss/opengauss:latest` Docker image), with dbt-core 1.12.8 and dbt-postgres 1.11.0.
