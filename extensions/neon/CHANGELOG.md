# Changelog

## 0.1.0

- Neon connection (serverless PostgreSQL): tile, form (connection string paste with **Fill in**, host, port, database, user, password, pooled switch, SSL mode, channel binding, endpoint-id option, connect timeout, schema with a "List schemas" picker), test, SQL Editor and Notebooks queries with Stop, Data tree with tables and views of every user schema, primary keys, foreign keys and serial columns.
- Pasting the Neon console's connection string (also `psql '...'`) fills the form: host, port, database, user, password, `sslmode`, `channel_binding`, pooled or direct (`-pooler` host) and `options=endpoint=...`.
- **Pooled connection** switch moves the host between the endpoint's direct host and its `-pooler` host (PgBouncer, transaction mode). A pooled connection sends no search path; Stop uses the protocol cancel request (over TLS with SNI). The form explains the transaction-mode limits.
- TLS always for `*.neon.tech` hosts, with the endpoint host as the TLS SNI name; `endpoint=<endpoint id>` in the startup options for networks without SNI (only for `neon.tech` hosts). Channel binding (SCRAM-SHA-256-PLUS) on by default.
- Cold start: a 30 s connect timeout (form field) and one automatic retry of a first connection that times out or drops, with a "Waking the Neon compute" log line and a clear error if the compute still does not answer. Login and database errors are not retried.
- Optional Neon API key (Studio keystore, `db-neon-api-key-<name>`; not saved in the connection, not exported): lists projects, a project's branches with their read-write compute host (picking one fills the host) and a branch's databases, from `console.neon.tech/api/v2`.
- Stop on a direct connection: `pg_cancel_backend` on the backend's own `pg_backend_pid()`, from a second connection.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`. Dates, timestamps, `bigint` and `numeric` come back as text. Notebooks: Studio's row cap is put on the query itself.
- dbt support: `dbt-postgres` profiles (`type: postgres`) on the direct host even for a pooled Studio connection, with `sslmode`, `connect_timeout` and `retries: 1`; they also run on the v2 (Rust) engine.
- Rosetta CLI JDBC URL (`jdbc:postgresql://`, direct host).
- Tested against a local stand-in (PostgreSQL 17.12 with TLS only and SCRAM, `postgres:17-alpine`) with dbt-core 1.12.8 and dbt-postgres 1.11.0. Not tested against Neon itself (no free server without signing up).
