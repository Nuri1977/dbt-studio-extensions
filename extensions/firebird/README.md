# Firebird for Rosetta Studio

Adds **Firebird** (3.0, 4.0 and 5.0) as a database connection. Queries go through a pure-JavaScript Firebird driver inside the extension, so no Firebird client library is needed for Studio itself.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Firebird** | `firebird` | [`node-firebird`](https://www.npmjs.com/package/node-firebird) 2.28, pure JavaScript, bundled | `dbt-firebird` (`firebird`) | `jdbc:firebird://host:3050/<path or alias>?charSet=UTF-8` (Jaybird) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.firebird-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-firebird`. It uses the Python `firebird-driver`, which needs **Firebird's client library** (`libfbclient.so` / `fbclient.dll` / `libfbclient.dylib`) on the computer. Use the client of Firebird **4.0 or 5.0** for a Firebird 4 or 5 server (see dbt below).
3. **Connections → Add**, pick Firebird, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | empty | The Firebird server. Docker: `localhost`. |
| Port | `3050` | Firebird's default port (`RemoteServicePort` in `firebird.conf`). |
| Database | empty | The database **as the server sees it**: its file path on the server (`/var/lib/firebird/data/studio.fdb`, `C:/data/studio.fdb`) or an alias from the server's `databases.conf`. A bare file name such as `studio.fdb` works only if it is an alias. |
| User / Password | `SYSDBA` / empty | `SYSDBA`, or a user made with `CREATE USER`. |
| Role | empty | Optional SQL role to connect with. |
| Character set | `UTF8` | The connection character set: `UTF8` for new databases; older databases often use `WIN1252` or `ISO8859_1`. `NONE` passes bytes as they are. |

There is no schema field: Firebird up to 5.0 has no schemas. One database holds all tables and views, the Data tree shows them under Studio's "default" group, and SQL names them without a prefix.

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## What the server needs

Nothing beyond a stock install: the Docker image `firebirdsql/firebird:5` works as it is.

- **Authentication.** The driver signs in with SRP (`Srp512`, `Srp384`, `Srp256`, `Srp`; Firebird 4/5's default `AuthServer` is `Srp256`, Firebird 3's is `Srp`) and, for servers set up with it, `Legacy_Auth`. The user must exist in the security database for one of the plugins in the server's `AuthServer` list.
- **Wire encryption.** The driver offers encryption (ChaCha64, ChaCha or Arc4), so a server with `WireCrypt = Required` (Firebird's default for the server), `Enabled` or `Disabled` all work. Tested: Firebird 5.0.4 with the defaults (encrypted, Srp256), and with `WireCrypt = Disabled` plus `Legacy_Auth`.
- **Database access.** A path must be allowed by `DatabaseAccess` in `firebird.conf` (`Full` by default; `Restrict` limits it to listed folders), or use an alias from `databases.conf`.
- **Firebird 2.5 and older** are not supported: the extension relies on `FETCH FIRST` and on `RDB$RELATION_FIELDS.RDB$IDENTITY_TYPE`, both new in 3.0. Firebird 6 (schemas) has not been tried.

## dbt

- `profiles.yml` is written from the connection: `type: firebird`, `host`, `port`, `path` (the Database field), `user` and `password` as `env_var` references (the password with an empty default), `charset`, `role` when set, and `threads: 1` (dbt-firebird recommends one thread; it retries lock conflicts itself).
- dbt-firebird has no schemas either: it derives dbt's `database` label from the file name, uses `main` as the schema label, and renders only the **quoted** table name. Models are therefore created with the name as written (`"customer_orders"`, lower case). To use existing upper-case tables as sources, give `identifier: CUSTOMERS` in `sources.yml`.
- A dbt project that is cloned or imported with a `firebird` profile becomes a Firebird connection (`path` or `db_file`, `charset`, `role`).
- **Client library version.** With a Firebird 4 or 5 server, use Firebird's 4.0 or 5.0 client library. The 3.0 client (Ubuntu's `libfbclient2` package, for example) cannot describe `INT128` results, which Firebird 4/5 give for `SUM` over `NUMERIC`/`BIGINT` columns, and dbt-firebird's table materialization stops with `Data type unknown`. The other way out is `DataTypeCompatibility = 3.0` in the server's `firebird.conf`, which maps the new types to 3.0 ones (this loses the scale of some results, e.g. `1.00` comes back as `1`).

## Rosetta layers

The Rosetta CLI gets `jdbc:firebird://<host>:<port>/<database>` with `charSet=<Java name>` (`UTF-8`, `windows-1252`, `ISO-8859-1`, ...) or, for a character set without a Java name, `encoding=<Firebird name>`; and `roleName=<role>` when a role is set. An absolute Unix path keeps its own slash (`jdbc:firebird://h:3050//var/lib/firebird/data/studio.fdb`), as Jaybird expects. The user and password are `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs Jaybird (`org.firebirdsql.jdbc.FBDriver`, Maven `org.firebirdsql.jdbc:jaybird`) in its drivers folder.

## How queries run

- A statement takes an attachment for itself; idle attachments of the same settings are reused, and one unused for five minutes is closed. The Test Connection button opens its own.
- Each statement runs in a READ COMMITTED transaction of its own and is committed (rolled back when it fails). Several statements in one run go one after the other and the grid shows the last result. A semicolon inside a string, a comment, or a PSQL body (`EXECUTE BLOCK ... AS ... END`, `CREATE PROCEDURE / TRIGGER / FUNCTION / PACKAGE ... AS ... END`, with its `DECLARE VARIABLE` lines) does not split; isql's `SET TERM ^ ;` ... `SET TERM ; ^` is understood too.
- `BIGINT`, `INT128` and the `NUMERIC` / `DECIMAL` values stored in them come back as exact text (`9007199254740993`, `99999999999999.99`). `DATE`, `TIME` and `TIMESTAMP` come back as the text Firebird stored, not moved into the computer's time zone; `TIMESTAMP WITH TIME ZONE` as an ISO time in UTC. Text BLOBs come back as text; binary BLOBs, `BINARY` and `VARBINARY` as `0x...` hex. `CHAR(n)` keeps Firebird's trailing blanks.
- **Stop** sends the wire protocol's cancel (`op_cancel`, Firebird 2.5 and later) on the statement's own attachment; the statement ends with "Query cancelled" and the attachment answers the next one. If the cancel cannot be sent, the attachment is closed instead, which also ends the statement on the server.
- Notebooks: Studio's row cap becomes `FETCH FIRST n ROWS ONLY` on the query itself (Firebird has no `LIMIT`), so an `ORDER BY` keeps its order. A query with its own cap (`SELECT FIRST n` / `SKIP`, `ROWS`, `OFFSET`, `FETCH`) keeps it inside a derived table capped with `FETCH FIRST`. A cell that is not a `SELECT` / `WITH` (`EXECUTE PROCEDURE`, `EXECUTE BLOCK`) runs without the wrapper.
- The Data tree reads `RDB$RELATIONS` (user tables and views: `RDB$SYSTEM_FLAG = 0`, so `RDB$` and `MON$` tables are left out), `RDB$RELATION_FIELDS` and `RDB$FIELDS` (types such as `NUMERIC(18,2)`, `VARCHAR(40)`, `VARBINARY(4)`, `BLOB SUB_TYPE TEXT`, `TIMESTAMP WITH TIME ZONE`), primary and foreign keys from `RDB$RELATION_CONSTRAINTS`, `RDB$INDEX_SEGMENTS` and `RDB$REF_CONSTRAINTS`; identity columns are marked as auto-increment.
- Unquoted names are stored in upper case (`descriptor.sql.rules`: double quotes, upper-case folding, `fetch` row caps for the SQL Studio writes from the Data tree menu).
- An attach that gets no answer within 30 seconds stops with a hint about the host, port and firewall.

## Tested

- 28 unit tests with a stand-in driver: the dbt profile and its read-back, JDBC URLs, results with exact numbers, binary BLOBs read in the statement's transaction, statement splitting (PSQL bodies, `SET TERM`, `Q'...'` strings), the notebook row cap, attachments per statement, Stop (and Stop when the cancel cannot be sent), error messages, the Data tree and type names.
- Live, against Firebird 5.0.4 in Docker (`firebirdsql/firebird:5`, default `WireCrypt = Required` and `Srp256`): 13 of 13 tests in `tests/live.js`, including Stop on a four-way cross join of `RDB$TYPES` (cancelled after 1.5 s, attachment reused), exact `BIGINT` beyond 2^53 and `NUMERIC(18,2)`, a text BLOB, `VARBINARY`, an `EXECUTE BLOCK` with `DECLARE VARIABLE`, keys and an identity column, and `dbt debug` with the profile the extension writes. Also checked by hand against a second container with `WireCrypt = Disabled` and `Legacy_Auth`.
- dbt: `dbt-firebird` 0.1.1 with dbt-core 1.12.8 (Python 3.13): `dbt debug`, `dbt run` (a table and a view) and `dbt test` (unique, not_null) pass with the Firebird 5.0 client library. With Ubuntu's Firebird 3.0 client `dbt run` fails with `Data type unknown` (see dbt above).
- No public Firebird server that needs no sign-up was found, so only the local container was used.

## Logo

`assets/logo.svg` is a plain orange tile with the letters "FB", made for this extension. It is not the Firebird project's logo; Firebird is a name of the Firebird Foundation and is used only to name the connection.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/node-firebird.js from .build/package.json (needs npm)
npm run pack -- firebird          # from the repository root: builds dist/rosetta-studio.firebird-<version>.zip
```

`vendor/node-firebird.js` is `node-firebird` in one file, built with esbuild from the versions pinned in `.build/package-lock.json`, not minified. Its license is listed in `vendor/LICENSES.md`, with the full MPL-2.0 text in `vendor/node-firebird.LICENSE.txt`.
