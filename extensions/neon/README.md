# Neon for Rosetta Studio

Adds **Neon** (serverless PostgreSQL) as a database connection: a compute endpoint of a Neon project's branch, reached through Neon's proxy over TLS.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Neon** | `neon` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:postgresql://<direct host>:5432/<database>` (PostgreSQL JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL. What it adds for Neon:

- **Paste the connection string** from the Neon console's Connect dialog (also with `psql '...'` around it): host, port, database, user, password, SSL mode, channel binding, pooled or direct and the endpoint option are filled in.
- **Pooled connection** switch: moves the host to the endpoint's `-pooler` host (`ep-xxx-pooler.<region>.aws.neon.tech`, PgBouncer in transaction mode) and back.
- **TLS always** for `*.neon.tech` hosts (`disable` is refused), with the endpoint host as the TLS SNI name, which Neon's proxy uses to find the compute. For networks that strip SNI, **Send the endpoint id in options** adds `endpoint=<endpoint id>` to the startup `options` (Neon's documented fallback); it is only allowed for `neon.tech` hosts, because a plain PostgreSQL server refuses it.
- **Channel binding** (SCRAM-SHA-256-PLUS, what `channel_binding=require` in Neon's string asks for), on by default.
- **Cold start**: a suspended compute wakes on the first connection. The connect timeout is 30 s by default (a form field), and a first connection that times out or is dropped is tried **once more** after 1.5 s, with a log line "Waking the Neon compute at <host> ...". If the second try fails too, the error says so. A wrong password or database is not retried.
- **Neon API (optional)**: with a Neon API key (kept in Studio's keystore as `db-neon-api-key-<name>`, never in the saved connection or exported notebooks) the form lists your projects, a project's branches with each one's read-write compute host (picking a branch fills the host), and a branch's databases, from `https://console.neon.tech/api/v2`.
- **dbt on the direct host**: `profiles.yml` always gets the direct host, also when the Studio connection is pooled.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.neon-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`.
3. **Connections → Add**, pick Neon, paste the connection string (or fill in the fields) and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Connection string | | Pasted and turned into the fields below with **Fill in**; not saved itself. |
| Host | | The compute endpoint, `ep-<name>-<id>.<region>.aws.neon.tech` (or `...azure.neon.tech`). |
| Port | `5432` | |
| Database | `neondb` | |
| User / Password | | The role (`neondb_owner`) and its password (`npg_...`). |
| Pooled connection | off | On: the `-pooler` host. See "Pooled connections" below. |
| SSL mode | `require` | `require` (what Neon's string has), `verify-full` (Neon's certificates are from a public CA, so this works without a CA file), `verify-ca`. `disable` only for a non-Neon host. |
| Channel binding | on | SCRAM-SHA-256-PLUS when the server offers it. |
| Send the endpoint id in options | off | Only for networks or proxies that strip TLS SNI. |
| Connect timeout | `30` s | How long one connection attempt may take; one more try follows a timeout. |
| Schema | `public` | **List schemas** fills a picker. On a direct connection unqualified names look here first; dbt builds models here. |
| Neon API key, Project, Branch | | Optional, for the pickers (**List projects**, **List branches**, **List databases**). |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## Pooled connections

The `-pooler` host is PgBouncer in **transaction mode**: each statement (or transaction) may run on a different server connection, so no session state carries over: `SET`, temporary tables, prepared statements by name, `LISTEN`, session advisory locks. Because of that:

- A pooled Studio connection does not send the schema as the search path (`-c search_path` is a session setting the pooler would not keep, and it may refuse the startup option): qualify names (`demo.flights`), or set it for the role once with `ALTER ROLE <role> SET search_path = demo, public`.
- **Stop** uses PostgreSQL's cancel request with the key the pooler gave the client (PgBouncer forwards it to the right server connection), sent over TLS with the SNI name.
- **dbt always uses the direct host**: dbt keeps session state (search path, temporary tables in incremental models, transactions across statements).

Use the pooled host for many short connections; the direct host for dbt, migrations and long sessions.

## dbt

```yaml
type: postgres
host: ep-cool-darkness-123456.us-east-2.aws.neon.tech   # always the direct host
port: 5432
user: '{{ env_var("db-user-<name>") }}'
pass: '{{ env_var("db-password-<name>", "") }}'
dbname: neondb
schema: public
sslmode: require
connect_timeout: 30      # the form's connect timeout: time for the compute to wake
retries: 1               # dbt-postgres tries the connection once more
threads: 4
```

- `postgres` is one of the v2 (Rust) engine's built-in adapters, so dbt commands work on the v1 (Python) and the v2 engine.
- dbt-postgres has no `channel_binding` profile setting; libpq negotiates it on its own (set `PGCHANNELBINDING=require` in the environment to insist).
- A dbt project cloned or imported with a `postgres` profile can become a Neon connection when you add it with the Neon tile; the password is asked for.

## How queries run

- One connection per connection setting (direct and pooled are separate), reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection.
- **Stop** on a direct connection: `pg_cancel_backend(<pid>)` from a second connection, with the backend's own process id read once with `pg_backend_pid()` (behind Neon's proxy the id in the protocol's key data need not be the backend's). On a pooled connection: the protocol cancel request (above).
- Dates, timestamps, `bigint` and `numeric` come back as the text the server sends. `bytea` as `\x...` hex, arrays and JSON as JSON. Repeated column names get `_2`, `_3`.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order.
- The Data tree reads `information_schema` for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial / identity columns. Schemas and views that belong to an extension are left out.

## Rosetta layers

`jdbc:postgresql://<direct host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. The PostgreSQL JDBC driver sends SNI for host names, so no endpoint option is needed there.

## Tested

There is no free Neon server without signing up, so the live tests ran against a **local stand-in**: PostgreSQL 17.12 (`postgres:17-alpine`) with TLS on (a self-signed certificate), SCRAM-SHA-256 passwords and plain connections refused (`hostnossl ... reject`), as on Neon. From Node with the extension's own `main.js` (15 of 15 live tests):

- Test Connection, typed rows (`bigint` 9007199254740993 exact, `numeric(8,2)`, `date`), a view, the notebook wrapper with `ORDER BY`, a clear error for an unknown table, the Data tree and the schema picker.
- The connection is TLS (`pg_stat_ssl`: TLSv1.3); a connection with SSL off is refused.
- Channel binding: the driver authenticated with SCRAM-SHA-256-PLUS.
- A plain PostgreSQL server refuses `options=endpoint=...` (why the extension sends it only to `neon.tech` hosts).
- **Stop** on a direct connection (`pg_cancel_backend`) and on a pooled-mode connection (cancel request over TLS) ends a running `pg_sleep(20)` after about 1.5 s; the connection keeps working.
- **Cold start**: the container was paused (a suspended compute) and resumed after 4 s; with a 3 s connect timeout the first try timed out, the retry connected, and the "Waking the Neon compute" line was logged.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (2 models) and `dbt test` (6 tests) from the `profiles.yml` the extension writes (from a pooled Studio connection), over TLS.
- 35 unit tests with a stand-in driver, a stand-in TCP server for the cancel request, and a stand-in HTTP server for the Neon API.

**Not tested against Neon itself** (no account): Neon's proxy and its SNI routing, the `endpoint=` option fallback on Neon, the real `-pooler` endpoint (PgBouncer), cancellation through Neon's proxy, waking a real suspended compute, `verify-full` with Neon's certificates, and the Neon API (`console.neon.tech/api/v2`: only checked against a stand-in that answers in the shape of its documented `projects`, `branches`, `endpoints` and `databases` responses). The Rosetta CLI itself was not run (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain mark made for this extension (initials on a rounded square), not Neon's logo.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run build:vendor     # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- neon     # from the repository root: builds dist/rosetta-studio.neon-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
