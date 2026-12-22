# openGauss for Rosetta Studio

Adds **openGauss** as a database connection: a self-managed openGauss server (Enterprise or Lite edition) or the `opengauss/opengauss` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **openGauss** | `opengauss` | [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23, pure JavaScript, bundled, with openGauss's own logins added | [`dbt-postgres`](https://pypi.org/project/dbt-postgres/) (`postgres`) | `jdbc:opengauss://host:5432/<database>` (openGauss JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows the tables and views of every user schema in the Data tree (with column-store and partitioned tables marked), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.opengauss-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core, then the adapter `dbt-postgres`, and see [dbt](#dbt) for the user dbt logs in with.
3. **Connections → Add**, pick openGauss, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The server must listen on this address (`listen_addresses` in `postgresql.conf`) and let the client in (`pg_hba.conf`). |
| Port | `5432` | openGauss installs often use another port, such as 15400 or 26000. |
| Database | `postgres` |  |
| User / Password | `gaussdb` / empty | The Docker image makes `gaussdb` with the `GS_PASSWORD` password. The initial user (`omm` in the image) cannot log in over the network: openGauss refuses it with "Forbid remote connection with initial user", and the error says to use another user. |
| SSL mode | `disable` | As in libpq: `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. |
| Schema | `public` | **List schemas** fills a picker with the database's schemas (openGauss's own are left out; each user also has a schema of its own name). Unqualified names look here first, then in `public`, and dbt builds models here. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and the schema as `db-schema-<name>`.

## Logging in: SHA256, SM3 and md5

openGauss speaks PostgreSQL's wire protocol, but it keeps passwords as SHA256 keys by default (`password_encryption_type = 2`), or as SM3 keys, and asks for them with its own authentication requests. Two of them use codes that PostgreSQL gives to SASL, so the stock `pg` driver (and PostgreSQL's libpq, psql and psycopg2) cannot log in to a default openGauss server.

The extension's driver can. Its bundled `pg` is built with two small hooks (`.build/build.mjs`) that hand these requests to `vendor/opengauss-auth.js`:

| Server asks with | When | The extension answers |
|---|---|---|
| SHA256 (10) | password stored as sha256, `pg_hba.conf` says `sha256` | a proof over PBKDF2 (10000 iterations, or the user's own count) and HMAC-SHA256, openGauss's RFC 5802 scheme |
| SM3 (13) | password stored as sm3, `pg_hba.conf` says `sm3` | the same, with SM3 for the stored key |
| MD5_SHA256 (11) | `pg_hba.conf` says `md5`, password stored as sha256 only | md5 over the stored sha256 text and the salt |
| md5 (5) | password stored as md5 | PostgreSQL's md5, as stock `pg` |

Before it answers a SHA256 or SM3 request, the extension checks the server's signature: an openGauss server proves that it knows the password too. With a wrong password that check fails first, and Test Connection says "Invalid username/password, login denied", like openGauss itself, without sending anything. Nothing has to be changed on the server.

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

- dbt runs through `dbt-postgres`: openGauss answers the catalog queries and SQL it sends, and `dbt run` (tables and views, also a second run that replaces them, and `grants`) and `dbt test` work. `postgres` is one of the v2 (Rust) engine's built-in adapters.
- **The dbt user needs an md5 password.** dbt's driver psycopg2 logs in with PostgreSQL's libpq, which knows md5 but not openGauss's SHA256 or SM3. Give dbt a user whose password is stored as md5 as well, with an `md5` line for it in `pg_hba.conf` (the Docker image's catch-all line is `md5`):

  ```sql
  -- as a system administrator; the setting is reloaded at once
  ALTER SYSTEM SET password_encryption_type = 1;   -- store sha256 and md5
  CREATE USER studio_dbt PASSWORD '...';
  ALTER SYSTEM SET password_encryption_type = 2;   -- back to the default
  GRANT CREATE ON DATABASE postgres TO studio_dbt;
  ```

  ```
  host  all  studio_dbt  0.0.0.0/0  md5
  ```

  Then use a second openGauss connection in Studio with that user for the dbt project (the SQL Editor works with any user). With a sha256-only user dbt stops with "none of the server's SASL authentication mechanisms are supported" (`pg_hba.conf` says `sha256`) or "AUTH_REQ_SASL_CONT without AUTH_REQ_SASL" (`md5`).
- `dbt-gaussdbdws` 1.0.1 (`type: gaussdbdws`) also ran `debug`, `run` and `test` here, with the same md5 need. `dbt-opengauss` 1.0.1 is for dbt-core 1.0.1 and its package has no adapter module ("No module named 'dbt.adapters.opengauss'"), so it is not used.
- A dbt project that is cloned or imported with a `postgres` profile can be pointed at an openGauss connection you add yourself (a `postgres` profile is also Studio's own PostgreSQL connection).

## Rosetta layers

The Rosetta CLI gets `jdbc:opengauss://<host>:<port>/<database>?sslmode=<mode>&currentSchema=<schema>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs openGauss's JDBC driver (Maven `org.opengauss:opengauss-jdbc`) in its drivers folder; PostgreSQL's JDBC driver cannot do openGauss's SHA256 login.

## How queries run

- One connection per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh connection. A connection the server drops is replaced on the next statement; a refused login is closed at once.
- The schema is the connection's search path from the start (`-c search_path=<schema>,public` as a startup option), so unqualified names find it first, without a `SET`.
- Several statements in one run show the last result. A statement without rows shows the number of rows it changed.
- Dates, times, timestamps, `bigint` and `numeric` come back as the text the server sends: nothing is shifted into the computer's time zone or rounded. `bytea` is shown as `\x...` hex, arrays and JSON as JSON. In compatibility mode A (the default) a `DATE` column holds a time too and shows as `2026-01-02 00:00:00`.
- Repeated column names get `_2`, `_3`. Errors show the server's message; openGauss's `DETAIL: N/A` is left out.
- **Stop** sends `pg_cancel_backend(<id>)` from a second connection, as psql does on Ctrl+C, and the first connection stays open. openGauss runs each session on a thread, so the id is the 64-bit `pg_backend_pid()` of the session (read once when the connection opens), not the protocol's 32-bit process id. A user can stop its own statements without being an administrator.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `information_schema` for the connection's database: tables and views of every user schema, primary keys, foreign keys and serial columns. openGauss's own schemas (`pg_catalog`, `information_schema`, `dbe_perf` and the other `dbe_*`, `db4ai`, `blockchain`, `coverage`, `cstore`, `snapshot`, `sqladvisor`, `pkg_service`, `xmltype` ...) are left out.
- Each column of a column-store table carries `orientation: column` (and its `compression`), of a partitioned table `partitioned: true` (`subpartitioned` for two levels), and of a Ustore table (where the server has Ustore on) `storage_type: ustore`. They are read from `pg_class` (`reloptions`, `parttype`).
- The SQL assistant is told the openGauss specifics: compatibility modes (A, B, C, PG), column store and partitions, `INSERT ... ON DUPLICATE KEY UPDATE` and `MERGE` (no `ON CONFLICT`), no identity columns.

## Tested

Against openGauss Lite 7.0.0-RC3 (the `opengauss/opengauss:latest` Docker image, made to start as described in `scripts/live/README.md`) from Node with the extension's own `main.js`:

- Test Connection and queries as a user stored as sha256 (`pg_hba.conf` sha256), one stored as sm3, one stored as sha256 behind an md5 line, one with 2048 iterations, and md5 users; a wrong password refused before anything is sent; an unknown table as a clear error.
- `bigint` 9007199254740993 kept exact, `numeric(10,2)`, `date` in mode A; a view; a column-store table and a range-partitioned table in the Data tree; the schema picker without openGauss's schemas.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `pg_sleep(20)` after about 1.5 seconds, also for a user that is not an administrator, and the connection keeps working.
- dbt 1.12.8 with `dbt-postgres` 1.11.0: `dbt debug`, `dbt run` (a view and a table with `grants`, run twice) and `dbt test` from the `profiles.yml` the extension writes, as a user stored as md5 and sha256.
- 41 unit tests: the stand-in driver, the logins against keys and requests read from the server, and the bundled driver logging in to a stand-in openGauss server.

Not tested yet: openGauss Enterprise edition and its primary / standby clusters, the thread pool (`enable_thread_pool = on`), Ustore tables, TLS, compatibility modes B and PG for dbt, the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is a plain mark made for this extension (the initials on a rounded square), not openGauss's logo.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run build:vendor        # rebuild vendor/pg.js from .build/package.json (needs npm)
npm run pack -- opengauss   # from the repository root: builds dist/rosetta-studio.opengauss-<version>.zip
```

`vendor/pg.js` is `pg` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`, with the two openGauss hooks added while bundling (the build stops if they no longer fit). `vendor/opengauss-auth.js` is the extension's own login code, loaded by them at run time. The licenses are listed in `vendor/LICENSES.md`.
