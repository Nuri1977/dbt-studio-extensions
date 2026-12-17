# Changelog

## 0.1.0

- Supabase connection (the PostgreSQL of a hosted or self-hosted Supabase project, or the `supabase/postgres` Docker image): tile, form (connection string with Fill in, connection mode, host, port, database, user, password, SSL mode, schema with a "List schemas" picker, "Show Supabase system schemas"), test, SQL Editor and Notebooks queries with Stop, Data tree with tables and views, primary keys, foreign keys and identity columns.
- Pasted connection strings: the dashboard's URIs (direct, session pooler, transaction pooler), `psql` lines and `key=value` strings; placeholder passwords are left out and the string is not saved.
- Connection modes: direct (search path as a startup option, Stop with `pg_cancel_backend`), session pooler (`SET search_path` once, server process from `pg_backend_pid()`), transaction pooler (no session state: `SET LOCAL search_path` inside each statement, no prepared statements, Stop with the protocol CancelRequest and a 5-second fallback that closes the connection).
- Supabase's own schemas (`auth`, `storage`, `realtime`, `graphql`, `vault`, `extensions`, `cron`, `net`, `pgbouncer` ...) and extension-owned relations hidden unless asked for.
- Data tree marks: `row_level_security`, `rls_policies` and `rls_forced` on tables, `security_invoker` on views.
- TLS (`require`) by default for Supabase hosts, refused `disable` there; `extensions` kept on the search path; errors for the IPv6-only direct host, a pooler user without the project ref, and prepared statements on the transaction pooler.
- dbt support: `dbt-postgres` profiles (`type: postgres`); a transaction-pooler connection on 6543 gives dbt port 5432 of the same host. Rosetta CLI JDBC URL with `prepareThreshold=0` in transaction mode.
- Queries through the pure-JavaScript `pg` driver (node-postgres 8.23.1), bundled in `vendor/pg.js`.
- Tested against `supabase/postgres` 17.6.1.064 (PostgreSQL 17.6) in all three modes (no pooler), with dbt-core 1.12.8 and dbt-postgres 1.11.0. Supavisor, a hosted project and TLS untested.
