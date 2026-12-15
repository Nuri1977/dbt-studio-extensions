# Exasol for Rosetta DBT Studio

Adds **Exasol** as a database connection: an on-premises cluster, the `exasol/docker-db` container, or Exasol SaaS.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Exasol** | `exasol` | Exasol's [WebSocket JSON API](https://github.com/exasol/websocket-api) (protocol 3) over [`ws`](https://www.npmjs.com/package/ws) 8.23, pure JavaScript, bundled | [`dbt-exasol`](https://pypi.org/project/dbt-exasol/) (`exasol`), maintained by Exasol | `jdbc:exa:host:8563;schema=<schema>` (Exasol JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree (with primary and foreign keys), writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `dbt-studio.exasol-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: the driver is inside the extension, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-exasol`.
3. **Connections → Add**, pick Exasol, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | A database node or the cluster's address. |
| Port | `8563` | The database port (WebSocket and JDBC). |
| User / Password | `sys` / empty | A new `docker-db` container has `sys` with the password `exasol`. |
| Schema | (required) | **List schemas** fills a picker with the schemas you can see. Queries start in this schema and dbt builds models here. It may not exist yet: dbt creates it on its first run, and **Test Connection** does not fail for it. |
| Encrypt the connection (TLS) | on | Exasol 7.1 and later accept only TLS connections by default. |
| Verify the server certificate | off | Checks the certificate against the computer's certificate authorities. Leave it off for a self-signed certificate (`docker-db`, most clusters), or pin the certificate with its fingerprint. |
| Certificate fingerprint (advanced) | empty | The SHA-256 fingerprint of the server's certificate, 64 hex characters (colons allowed). The certificate is accepted when it matches, even self-signed: the `host/<fingerprint>` form of Exasol's drivers. `nocertcheck` turns the check off, as in Exasol's drivers. |
| Schemas in the Data tree (advanced) | empty | Comma-separated schema names; empty shows every schema you can see. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the schema as `db-schema-<name>`.

Names typed without quotes are folded to upper case, as Exasol and dbt-exasol do: a schema `demo` is the schema `DEMO`. A name with other characters (spaces, lower case after a quote) is used exactly as written.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: exasol
  dsn: <host>:8563
  user: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  dbname: DB
  schema: <schema>
  encryption: true
  validate_server_certificate: false
  threads: 4
  ```

  `validate_server_certificate` follows **Verify the server certificate**. With a fingerprint the `dsn` becomes `<host>/<fingerprint>:<port>`, which pyexasol checks itself. `dbname: DB` is dbt-exasol's name for Exasol's one database.
- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default every dbt command for such a connection would stop with "Env var required but not provided".
- dbt commands work on the **v1** (Python) engine only. The v2 (Rust) engine has no Exasol adapter, and Studio says so before a command runs.
- A dbt project that is cloned or imported with an `exasol` profile becomes an Exasol connection (the first host of the `dsn`); the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:exa:<host>:<port>;schema=<SCHEMA>`, with `;validateservercertificate=0` when the certificate is not checked, the fingerprint after the host (`jdbc:exa:<host>/<fingerprint>:<port>`) when one is given, and `;encryption=0` when TLS is off. The user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs Exasol's JDBC driver (Maven `com.exasol:exasol-jdbc`) in its drivers folder. The JDBC driver opens the schema at login and fails when it does not exist, so run dbt once before extracting a new schema.

## How queries run

- One session per connection setting, reused between statements and closed after five idle minutes or when the extension is switched off. **Test Connection** always opens a fresh session. A session the server drops is replaced on the next statement.
- The password is sent RSA-encrypted with the key the server hands out at login, as the protocol asks; the client names itself `Rosetta DBT Studio`. Autocommit is on.
- Several statements in one run (separated by `;`) go as one batch and show the last result. `CREATE SCRIPT` and `CREATE FUNCTION` runs go as they are, without the EXAplus `/` line. A statement without rows shows the number of rows it changed.
- At most 10,000 rows of a result reach the grid. Exasol keeps a larger result on the server and hands it out in pieces; the pieces past 10,000 rows are not fetched and the result is closed.
- `DECIMAL` with a scale, and integers beyond 2^53, come back as the text Exasol sends (`10.5`, `9007199254740993`): nothing is rounded. Exasol sends decimals without trailing zeros. `DATE` and `TIMESTAMP` come back as Exasol's text in the session time zone, not shifted into the computer's.
- Repeated column names get `_2`, `_3`; a column with no name is shown as `column1`, `column2`, ...
- **Stop** sends `abortQuery` on the same session (Exasol reads it while a statement runs); the session stays open.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `SYS.EXA_ALL_COLUMNS` and `SYS.EXA_ALL_CONSTRAINT_COLUMNS`: tables and views you can see, with primary keys and foreign keys (Exasol keeps them as metadata, enabled or not). Virtual schemas are left out, since listing them asks the remote system.

## Tested

Against Exasol 2026.1.2 (the `exasol/docker-db` container) as `sys`, from Node 22 and Node 20 (Studio's Electron 31) with the extension's own `main.js`:

- Test Connection with TLS and the certificate not checked, and with the certificate pinned by its fingerprint. A wrong password ("authentication failed"), a wrong fingerprint, the certificate check on a self-signed certificate, TLS off ("Only TLS connections are allowed") and a closed port come back as clear errors. A schema that does not exist yet passes.
- Queries: `DECIMAL(18,0)`, `DECIMAL(18,2)`, `DECIMAL(19,0)` and `DECIMAL(36,0)` beyond 2^53, `DOUBLE`, `BOOLEAN`, `DATE`, `TIMESTAMP`, `NULL`, repeated column names, three statements in one run, `INSERT` with its row count, a SQL error, a Lua script definition.
- A 250,000-row result: fetched in pieces, 10,000 rows shown, the session usable afterwards.
- The notebook wrapper with `ORDER BY AMOUNT DESC`: the rows come back in order.
- **Stop** cancels a two-way cross join after two seconds ("Client requested execution abort"), and the session keeps working.
- Data tree: a table with a primary key and a view; the schema filter.
- The schema picker (`exasol:list-schemas`).
- dbt 1.12.8 with `dbt-exasol` 1.12.3: `dbt debug` and `dbt run` (a table and a view model, twice) from the `profiles.yml` the extension writes, also with the fingerprint in the `dsn`; without `db-password-<name>` set, dbt reaches the server instead of stopping on the missing variable.

Not tested yet:

- Inside Studio itself (the form, the tile, the SQL Editor and Data tree screens).
- Exasol SaaS, a multi-node cluster, host ranges and lists (`exa1..3`; the form takes one host), OpenID tokens (only user and password are supported), virtual schemas.
- The Rosetta CLI itself (only the JDBC URL's form was checked against Exasol's documentation).

## Logo

`assets/logo.*` is the Exasol logo from the exasol/pyexasol repository (Exasol's documentation theme). It is the project's trademark and is used only to name the connection.

## Development

```
npm test                 # from this folder: node --test tests/*.test.js
npm run build:vendor     # rebuild vendor/ws.js from .build/package.json (needs npm)
npm run pack -- exasol   # from the repository root: builds dist/dbt-studio.exasol-<version>.zip
```

The tests run the extension against a stand-in Exasol server (the WebSocket API's login, execute, executeBatch, fetch, closeResultSet and abortQuery) served with the bundled `ws`. `vendor/ws.js` is `ws` in one file, built with esbuild from the versions pinned in `.build/package-lock.json`; its license is in `vendor/LICENSES.md`.
