# MonetDB for Rosetta Studio

Adds **MonetDB** (tested with 11.55, Dec2025-SP5) as a database connection: a server run by `monetdbd` (the usual setup and the `monetdb/monetdb` Docker image) or an `mserver5` of its own, with MonetDB's user and password sign-in.

| Tile | Type | Queries run through | dbt adapter |
|---|---|---|---|
| **MonetDB** | `monetdb` | MonetDB's MAPI protocol (the monetdbd port, 50000 by default), written in plain JavaScript with Node's `net` and `crypto` | None (no adapter on PyPI) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs MonetDB SQL in the SQL Editor and Notebooks (with **Stop**), shows schemas, tables and views with their columns and keys in the Data tree, and lists the database's schemas in the form.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.monetdb-<version>.zip` from this repository's `dist/` folder, and switch it on. There is no driver to install: the MAPI protocol is written in the extension itself.
2. **Connections → Add**, pick MonetDB, fill in the form and press **Test Connection**. It signs in to the database and runs `SELECT 1`.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The machine that runs `monetdbd` (or `mserver5`). `monetdbd` must listen beyond localhost (`monetdbd set listenaddr=all <dbfarm>`) to be reached from another machine. |
| Port | `50000` | The `monetdbd` port (or the `mapi_port` of an `mserver5`). |
| Database | `monetdb` | The database name only; `monetdb status` on the server lists them. |
| User | `monetdb` | The first user of a new database is `monetdb`. |
| Password | (empty) | Stored in Studio's keystore (`db-password-<name>`), never in `main.conf`. |
| Schema | (the user's default) | Where unqualified names are looked up: each run starts with `SET SCHEMA`. **List schemas** shows the schemas of the database (`sys.schemas`), user schemas first. |
| Show system tables in the Data tree | Off | Under **Advanced settings**. Lists the system tables and views (`sys.tables`, `sys.columns`...) as well. |
| Query timeout (seconds) | (none) | Under **Advanced settings**. Each run starts with `CALL sys.setquerytimeout(n)`; the server ends a query that runs longer. |

Not in 0.1.0: TLS (`monetdbs://`, MonetDB's TLS port) and `COPY INTO ... ON CLIENT` file transfers (the extension does not offer them to the server).

## dbt

There is no dbt adapter for MonetDB on PyPI (`dbt-monetdb` and `monetdb-dbt` do not exist), so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## How queries run

Queries are **MonetDB SQL**, the database's own dialect, and results are tabular. There is no translation from another SQL dialect.

- The extension speaks MAPI protocol 9, the text protocol of MonetDB's own clients: messages in blocks of up to 8,190 bytes, the challenge-response sign-in (the password hashed with the server's password hash, then with the salt and the strongest hash both sides know, SHA-512 on current servers), the second round `monetdbd` asks for when it proxies to the database (`^mapi:merovingian://proxy`) or a redirect to another server (`^mapi:monetdb://host:port/db`), and the handshake options auto-commit, reply size, size header and the computer's time zone. Each run opens its own connection with auto-commit and closes it afterwards.
- The text of the SQL Editor goes to the server as one command; MonetDB runs several statements separated by `;` in turn (a `CREATE FUNCTION ... BEGIN ...; END` stays whole), and the grid shows the answer of the last one.
- The first answer brings up to 1,000 rows; more come with `Xexport` until the result is read or 10,000 rows are shown.
- Values: `TINYINT`, `SMALLINT`, `INTEGER`, `REAL` and `DOUBLE` are numbers; `BIGINT` and `HUGEINT` are numbers, or text with every digit outside JavaScript's safe range; `DECIMAL` is text with its scale (`12.50`); `BOOLEAN` is true or false; `DATE`, `TIME`, `TIMESTAMP`, the `WITH TIME ZONE` types (in the computer's time zone, with the offset), intervals (`90.000` seconds, `14` months), `UUID` and `INET` are the server's text; `VARCHAR`, `CHAR`, `CLOB`, `JSON` and `URL` are text (escapes undone); `BLOB` is `0x` and hex.
- `INSERT`, `UPDATE`, `DELETE` and `MERGE` answer the number of rows changed; DDL answers none.
- Errors show MonetDB's message and its SQLSTATE, as in `syntax error, unexpected IDENT in: "selec" (SQLSTATE 42000)`, with a hint for a wrong password, a missing database, a database under maintenance, a closed port or a timeout.

```sql
SELECT carrier, COUNT(*) AS flights, AVG(delay_minutes) AS avg_delay
FROM flights
GROUP BY carrier
ORDER BY avg_delay DESC
LIMIT 5;
```

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. The extension takes the wrapper off and runs the cell as written, with n as the reply size and the most rows read, so an `ORDER BY` in the cell holds and a cell that is not a `SELECT` still runs.

### Stop

Each connection names itself to the server with MAPI's client info (`Xclientinfo`, on servers that offer it, as 11.55 does), with a random remark. **Stop** answers at once (the grid reads `Query cancelled`), then, on a second connection, finds the running query of the session with that remark in `sys.queue()` and `sys.sessions` and ends it with `CALL sys.stop(tag)`, and closes the connection. Seen on 11.55: the query ends at once ("received stop signal") and `sys.queue()` shows it as aborted. On a server without client info, Stop only closes the connection.

### Data tree

- Schemas, tables and views come from `sys.schemas` and `sys.tables` (temporary tables left out; system tables only with **Show system tables**). User tables of the `monetdb` user often live in the schema `sys`.
- Columns come from `sys.columns` in their order, with MonetDB SQL type names (`VARCHAR(40)`, `DECIMAL(10,2)`, `CLOB`, `TIMESTAMP WITH TIME ZONE`...), nullability and `AUTO_INCREMENT` (a default taken from a sequence).
- Primary keys and foreign keys come from `sys.keys` and `sys.objects`.

## Tested

- 29 unit tests against a stand-in server on a local socket that speaks MAPI: the sign-in with the proxy round, the hash and the handshake options, an older server without options, a redirect, refused sign-ins, a server that is not MonetDB, the values of each type and the escapes in strings, answers spread over many blocks and a statement longer than one block, `Xexport` paging and the row cap, the notebook cap, several statements, errors, the query timeout, the schema, the client info, Stop's `sys.queue()` lookup and `sys.stop`, the Data tree and schema picker, the form and the keystore.
- Live, against `monetdb/monetdb:latest` (MonetDB 11.55.11, Dec2025-SP5) in Docker: 17 of 17 checks pass (a schema with two tables, a foreign key and a view created, Test Connection, typed rows with a `BIGINT` past 2^53, `DECIMAL`, `TIMESTAMP`, `UUID` and a `CLOB` with a newline and quotes, `HUGEINT`, `BOOLEAN`, `BLOB`, `JSON`, intervals and time zones, a notebook cell that keeps its `ORDER BY` and one cut to its cap, clear errors, a wrong password, a missing database and a missing schema, the schema setting, `Xexport` paging and the 10,000-row cap, several statements, the Data tree with keys, the view and system tables, the schema picker, the query timeout, and Stop for a long query, checked gone from `sys.queue()`).
- No free public MonetDB server for testing was found.

## Logo

`assets/logo.svg` is a plain green tile with the letters MD and three bars drawn for this extension. It is not the MonetDB logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- monetdb                # from the repository root: builds dist/rosetta-studio.monetdb-<version>.zip
```
