# Supabase for Rosetta Studio

Adds **Supabase** as a database connection: the PostgreSQL database behind a Supabase project, hosted on supabase.com, self-hosted, or the `supabase/postgres` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Supabase** | `supabase` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://host:port/postgres` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be filled in from a pasted connection string, saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows the tables and views of your schemas in the Data tree (with Supabase's own schemas hidden, and each table's Row Level Security marked), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

What it adds over a plain PostgreSQL connection:

- **Connection string.** Paste what the dashboard's **Connect** dialog shows (a URI, a `psql` line or `key=value` pairs) and press **Fill in**: host, port, user, database, mode and SSL mode are set. A placeholder password (`[YOUR-PASSWORD]`) is not copied; a real one is, and the string itself is never saved.
- **Three connection modes**, as Supabase offers them: direct, session pooler and transaction pooler, each handled the way that mode needs (below).
- **Supabase's schemas hidden**: `auth`, `storage`, `realtime`, `graphql`, `vault`, `extensions`, `cron`, `net`, `pgbouncer` and the rest stay out of the Data tree and the schema picker unless **Show Supabase system schemas** is ticked.
- **Row Level Security in the Data tree**: every table carries `row_level_security` (`enabled` / `disabled`), `rls_policies` (the number of policies) and `rls_forced` when forced; every view carries `security_invoker` (`false` means the view runs with its owner's rights and bypasses RLS). On Supabase every table in an exposed schema is reachable with the anon key, so this is the thing to check.
- **TLS by default** for `*.supabase.co` and `*.supabase.com` hosts (`require`; `disable` is refused there), none for a local stack.
- The search path keeps Supabase's `extensions` schema (`<schema>, public, extensions`), so `uuid_generate_v4()` and other extension functions work unqualified.
- Errors that say what to do: the IPv6-only direct host, a pooler user without the project ref ("Tenant or user not found"), prepared statements on the transaction pooler.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.supabase-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension: nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick Supabase, paste the connection string (or fill in the fields) and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Connection string | empty | Optional. **Fill in** reads it; it is not saved. |
| Connection mode | Direct | Direct, Session pooler or Transaction pooler. Changing it moves a default port (5432 / 6543). |
| Host | `localhost` | `db.<project-ref>.supabase.co` (direct) or `aws-0-<region>.pooler.supabase.com` (pooler). A pooler host switches the mode to a pooler mode. |
| Port | `5432` | 5432 for direct and the session pooler, 6543 for the transaction pooler. The Supabase CLI's local stack: 54322. |
| Database | `postgres` |  |
| User / Password | `postgres` / empty | Direct: `postgres`. Pooler: `postgres.<project-ref>` (the poolers share one host per region, so the user names the project). The database password from Project Settings → Database, not an API key. |
| SSL mode | `disable` (`require` for Supabase hosts) | As in libpq: `disable`, `require`, `verify-ca`, `verify-full`. Supabase hosts take TLS only. |
| Schema | `public` | **List schemas** fills a picker. Unqualified names look here first, then `public`, then `extensions`; dbt builds models here. |
| Show Supabase system schemas | off | Shows `auth`, `storage`, `vault` ... (and extension-owned views) in the Data tree and the picker. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## Connection modes

| Mode | Host and port | How Studio uses it |
|---|---|---|
| Direct | `db.<ref>.supabase.co:5432` | One server connection. The search path is a startup option. **Stop**: `pg_cancel_backend(<pid>)` from a second connection. Hosted projects: this host is IPv6 only unless the project has the IPv4 add-on; on an IPv4 network use the session pooler (the error says so). |
| Session pooler | `aws-0-<region>.pooler.supabase.com:5432`, user `postgres.<ref>` | Supavisor gives the client one server connection for its whole session. The poolers do not pass startup options on, so the search path is set with `SET search_path` once after connecting, and the server process id is read with `pg_backend_pid()` (the pooler's own key does not name it). **Stop**: `pg_cancel_backend` of that process from a second pooler connection. |
| Transaction pooler | the same host, port 6543 | A server connection is lent for one transaction only, so nothing is kept on the session: no startup options, no `SET`, no prepared statements (every statement is sent as a plain query; node-postgres only prepares named statements, and Studio names none). When the connection has its own schema, `SET LOCAL search_path TO ...;` is put in front of each statement, in the same query string, which PostgreSQL runs as one transaction, so the setting is gone after the statement. Statements PostgreSQL refuses inside a transaction (`VACUUM`, `CREATE INDEX CONCURRENTLY`, `CREATE DATABASE`, `ALTER SYSTEM` ...) go as they are, and then find tables by the server's default search path: qualify the names there. `SET`, `PREPARE`, temporary tables, `LISTEN` and advisory locks do not last from one run to the next in this mode. **Stop**: the protocol's CancelRequest goes to the pooler with the key it handed out (as libpq's `PQcancel`); if the statement still runs 5 seconds later, Studio closes that connection and opens a new one for the next statement. |

A self-hosted Supabase or a dedicated pooler (`db.<ref>.supabase.co:6543`) works the same way: pick the mode that matches the port.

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
  sslmode: require
  threads: 4
  ```

- dbt keeps a session for a run (transactions, temporary relations), so it should not go through the transaction pooler. For a connection in transaction-pooler mode on port 6543 the profile gets **port 5432 of the same host**: the session pooler on a pooler host, the direct connection on `db.<ref>.supabase.co`. The user stays the same. A transaction pooler on another port (self-hosted) keeps its port: point dbt at a session port there yourself.
- The password reference has an empty default, so a user with no stored password does not stop every dbt command with "Env var required but not provided".
- A Supabase database is PostgreSQL, so dbt runs through `dbt-postgres`; there is no separate adapter. To keep a model's table safe from the anon key, turn on RLS in a post-hook: `{{ config(post_hook="alter table {{ this }} enable row level security") }}` (the demo project does this, and the Data tree then shows it).
- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine.
- An imported dbt project with a `postgres` profile on a Supabase host gets its mode and SSL mode from the host and port.

## Rosetta layers

The Rosetta CLI gets `jdbc:postgresql://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, plus `prepareThreshold=0` in transaction-pooler mode (the JDBC driver would otherwise name server-side prepared statements, which the pooler does not keep). The user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the PostgreSQL JDBC driver (Maven `org.postgresql:postgresql`).

## How queries run

- One connection per connection setting (and mode), reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text the server sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` (tables and views the user may see, primary keys, foreign keys, identity and serial columns) and `pg_class` / `pg_policy` for the RLS marks. Hidden by default: `pg_catalog`, `information_schema`, Supabase's schemas (`auth`, `storage`, `realtime`, `_realtime`, `graphql`, `graphql_public`, `extensions`, `vault`, `pgsodium`, `pgsodium_masks`, `supabase_functions`, `supabase_migrations`, `net`, `cron`, `pgbouncer`, `pgmq`, `pgtle`, `repack`, `_analytics`, `_supavisor`, `supabase_admin`) and views and tables that belong to an extension.

## Tested

Against `supabase/postgres:17.6.1.064` (PostgreSQL 17.6 with Supabase's roles, schemas and extensions; user `postgres`, which is not a superuser there, as on a hosted project), from Node with the extension's own `main.js`:

- Test Connection; queries with `bigint` 9007199254740993 kept exact, `numeric(10,2)` and `date`; a `uuid_generate_v4()` default found through the `extensions` schema on the search path; the notebook wrapper with `ORDER BY`; a clear error for an unknown table.
- Data tree: an RLS table with two policies (`row_level_security: enabled`, `rls_policies: 2`), a table without RLS, a `security_invoker` view; `auth`, `storage`, `extensions`, `vault`, `graphql` ... hidden, and shown (with `auth.users`) when asked; the schema picker both ways.
- **Stop** ends a running `pg_sleep(20)` within a second of the press in each mode (the transaction-mode CancelRequest well inside its 5-second grace), and the connection keeps working.
- The session and transaction modes were run straight against the server (the image has no pooler): `SET search_path` once and `pg_backend_pid()` in session mode; `SET LOCAL` per statement in transaction mode, with the server connection's own search path unchanged afterwards, `VACUUM` sent as it is, and Stop through the protocol CancelRequest. The whole live suite passes with each of the three modes as the main mode (16 checks each).
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (a view and a table model, the table with RLS turned on by a post-hook) and `dbt test` (5 tests) from the `profiles.yml` the extension writes.
- 33 unit tests with a stand-in driver, including the connection-string formats, the three modes, the transaction-mode statement text, and the CancelRequest bytes sent to a local socket.

Not tested yet (no account and no local pooler): a hosted Supabase project, **Supavisor** itself (the session and transaction poolers: whether it forwards the CancelRequest, and the behaviour behind it), TLS (the image runs without it), the IPv6-only direct host, and the Rosetta CLI itself (only the JDBC URL's form was checked). There is no public Supabase database to try without signing up.

## Logo

`assets/logo.svg` is a plain mark made for this extension (initials on a rounded square), not Supabase's logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- supabase    # from the repository root: builds dist/rosetta-studio.supabase-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
