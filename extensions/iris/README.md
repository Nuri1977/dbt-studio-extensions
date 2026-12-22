# InterSystems IRIS for Rosetta Studio

Adds **InterSystems IRIS** as a database connection: IRIS Data Platform, IRIS for Health, or IRIS Community Edition such as the `intersystemsdc/iris-community` Docker image.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **InterSystems IRIS** | `iris` | The IRIS superserver (port 1972) over the xDBC protocol, with a pure-JavaScript client built into this extension | [`dbt-iris`](https://pypi.org/project/dbt-iris/) (`iris`), community adapter that uses `intersystems-irispython` | `jdbc:IRIS://host:1972/NAMESPACE` (InterSystems JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its schemas, tables, views and columns in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.iris-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle and no native code: it talks to the superserver with Node's own `net` and `tls`.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-iris` (it pulls in `intersystems-irispython`).
3. **Connections → Add**, pick InterSystems IRIS, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | |
| Port | `1972` | The **superserver** port, not the web port (52773). Docker images usually map it, for example `-p 1972:1972`. Pointing at the web port answers with a hint after 10 seconds. |
| User / Password | `_SYSTEM` / empty | A fresh IRIS asks for a new `_SYSTEM` password on first login; see "A new IRIS" below. |
| Namespace | `USER` | **List namespaces** fills a picker (`%SYS` left out). |
| Schema | `SQLUser` | Where dbt builds models. **List schemas** fills a picker. IRIS makes a schema when its first table is created. |
| Use TLS | Off | When the superserver is set up for TLS. **Trust the server certificate** accepts a self-signed one. |
| Show system schemas | Off | Shows `%Library`, `%Dictionary`, `Ens*` and `INFORMATION_SCHEMA` in the Data tree. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

### A new IRIS

A new IRIS Community container has `_SYSTEM` / `SYS` with the password marked as expired, and every login fails with "Password change required" until it is changed. Change it in the Management Portal (`http://host:52773/csp/sys/UtilHome.csp`), or once from the container:

```
docker exec -i <container> iris session IRIS -U %SYS <<'EOS'
do ##class(Security.Users).UnExpireUserPasswords("*")
set p("Password")="SYS",p("ChangePassword")=0,p("PasswordNeverExpires")=1
write ##class(Security.Users).Modify("_SYSTEM",.p)
halt
EOS
```

## dbt

- `profiles.yml` is written from the connection: `type: iris`, `hostname`, `port`, `namespace`, `username` and `password` as `env_var` references (the password with an empty default), `schema` and `threads: 4`.
- dbt-iris connects to the superserver port too, through `intersystems-irispython`.
- A dbt project that is cloned or imported with an `iris` profile becomes an IRIS connection (`hostname`, `host` or `server`; `namespace` or `database`).

## Rosetta layers

The Rosetta CLI gets `jdbc:IRIS://<host>:<port>/<NAMESPACE>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the InterSystems JDBC driver (Maven `com.intersystems:intersystems-jdbc`) in its drivers folder.

## How queries run

- The extension opens a superserver connection per run and speaks xDBC (protocol 69, so `WITH` queries work), the protocol the InterSystems JDBC and ODBC drivers use. Each statement is prepared and run on the server; results are fetched in batches until the end.
- Several statements in one run (split on `;` outside quotes and comments) go one after another on the same connection. The last result is shown. IRIS itself takes one statement per request.
- Values come in ODBC display form. `DATE`, `TIME` and `%PosixTime` columns (sent by IRIS as `$HOROLOG` days, seconds and a 64-bit value) are turned into `2026-12-01`, `10:11:12` and `2026-12-01 10:11:12`. Decimals keep their scale (`2475.0` for `NUMERIC(8,1)`); whole numbers too big for JavaScript stay text. `BIT` becomes true/false. Stream columns are read from the server, up to 64 KB each.
- **Stop** runs `SELECT %SYSTEM.CancelQuery(<job>)` on a second connection: IRIS interrupts the statement, which ends with SQLCODE -456, and the grid shows "Query cancelled" (about 1.5 seconds in tests). If the statement has not ended 3 seconds after the cancel, the socket is dropped as well. Dropping the socket alone does not stop IRIS; the server process keeps running the statement.
- Notebooks: Studio's row cap becomes the server's row limit and the cell's SQL runs as written, so an `ORDER BY` keeps its order.
- Unqualified table names resolve to `SQLUser`, not to the connection's schema: name the schema in queries (`SELECT * FROM demo.flights`).
- `LIMIT` works on the IRIS 2026.1 tested here; older releases need `SELECT TOP n`, which works everywhere.
- The Data tree reads `INFORMATION_SCHEMA` (tables, views, columns, primary and foreign keys) for the namespace.

## Tested

- 31 unit tests: the xDBC client against a stand-in superserver ($LIST encoding, password scrambling, the handshake, errors), and the extension against a stand-in connection (typed values, the dbt profile, the JDBC URL, notebook paging, several statements, streams, Stop and its fallback, the Data tree, pickers).
- Live, against `intersystemsdc/iris-community` (IRIS 2026.1 Build 234U) in Docker: 12 of 12 checks pass (Test Connection, typed rows, a notebook cell, an error, the Data tree with keys, both pickers, a CTE, Stop and `dbt debug`).
- dbt-iris 2.0.0 (dbt-core 1.12.8, intersystems-irispython 5.4.2): `dbt debug`, `dbt run` (two table models) and `dbt test` (four tests) pass.
- No free public IRIS server was found that works without signing up: InterSystems' cloud sandboxes need an InterSystems account.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not InterSystems' logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- iris              # from the repository root: builds dist/rosetta-studio.iris-<version>.zip
```
