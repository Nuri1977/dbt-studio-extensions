# Apache Calcite Avatica for Rosetta Studio

Adds any database served by an **Apache Calcite Avatica** server as a connection. Avatica is the HTTP protocol of Calcite's remote JDBC driver: an Avatica server wraps a JDBC database (its standalone server, a server built on Avatica's `HttpServer`, or a product that speaks it) and answers JSON or Protobuf requests over HTTP or HTTPS.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Calcite Avatica** | `avatica` | Avatica requests over HTTP (port 8765 by default), JSON or Protobuf, written with Node's `http` and `https` and a small built-in Protobuf codec | None (no maintained adapter) | `jdbc:avatica:remote:url=http://host:8765;serialization=JSON` (Avatica's remote driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs the database's own SQL in the SQL Editor and Notebooks (with **Stop**), shows schemas, tables, views and their columns in the Data tree, lists schemas with the database's product and version in the form, and gives the Rosetta CLI a JDBC URL.

## What the server needs

An Avatica server reachable over HTTP or HTTPS, in JSON or Protobuf serialization. Studio sends what the server's JDBC driver gets: the **database user and password** go into the Avatica connection (`openConnection`'s `user` and `password`). When the server itself asks for an HTTP sign-in (`avatica_user` and `avatica_password` in Avatica's own driver), choose **HTTP Basic** or **HTTP Digest** and give that user. SPNEGO (Kerberos) is not supported.

The Avatica project's standalone server is enough to try it:

```
java -cp avatica-standalone-server-1.30.0-shadow.jar:hsqldb-2.7.4.jar \
  org.apache.calcite.avatica.standalone.StandaloneServer \
  -u jdbc:hsqldb:hsql://127.0.0.1:9001/demo -p 8765 -s JSON
```

(`-s PROTOBUF` for Protobuf, its default; the database's JDBC driver goes on the class path.)

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.avatica-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle.
2. **Connections → Add**, pick Apache Calcite Avatica, fill in the form and press **Test Connection**. It opens an Avatica connection and reads `databaseProperties`, so it runs no SQL and works whatever the database.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The Avatica server. |
| Port | `8765` | |
| Base path | empty | Only when the server answers under a path, for example behind a proxy, or Apache Druid's `druid/v2/sql/avatica`. |
| Serialization | JSON | **JSON** or **Protobuf**, as the server is set. A wrong choice gets a message that names the right one. |
| Use HTTPS | Off | On for a server with TLS or behind an HTTPS proxy. **Trust the server certificate** accepts a self-signed certificate. |
| Database user, Database password | empty | Passed to the database behind the server. Empty when it needs none. |
| HTTP sign-in | None | **HTTP Basic** (sent with every request) or **HTTP Digest** (MD5 or SHA-256, `qop=auth`, answered after the server's challenge) with an HTTP user and password: the server's own sign-in, not the database's. |
| Schema in the Data tree | empty | Empty for all schemas. **List schemas** offers the names. |
| Show the system schemas | Off | Lists `INFORMATION_SCHEMA`, `SYSTEM_LOBS`, `SYS` and the like in the Data tree. |

**List schemas** calls Avatica's `getSchemas` (`getCatalogs` for a database without schemas) and shows the database's product and version with Avatica's, for example `HSQL Database Engine 2.7.4 (Avatica 1.30.0)`.

The database user and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. The HTTP user and password are kept only while an HTTP sign-in is chosen.

## dbt

There is no maintained dbt adapter for Avatica on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

The Rosetta CLI gets `jdbc:avatica:remote:url=<http|https>://<host>:<port>[/<path>];serialization=JSON|PROTOBUF`, with `;authentication=BASIC` or `DIGEST` when an HTTP sign-in is chosen: the URL form of Avatica's remote driver (`org.apache.calcite.avatica.remote.Driver`, in `avatica-core`). That driver takes the HTTP user as `avatica_user` and `avatica_password`. Not tested with the Rosetta CLI.

## How queries run

Queries are the SQL of the database behind the server, as written, with tabular results. There is no translation from another SQL dialect.

- Each run is one Avatica connection: `openConnection`, `connectionSync` (autoCommit on, so a write is committed at once), `createStatement`, then `prepareAndExecute` for each statement with a first frame of up to 1,000 rows, `fetch` for the next frames until the result is done or 10,000 rows are read, and `closeStatement` and `closeConnection` at the end, also after an error.
- JSON and Protobuf give the same rows. Column types are the database's own names from the result's signature.
- Values: whole numbers past 2^53 and decimals with more than 15 digits are kept as text, every digit; `DECIMAL` is text with its column's scale (`800.00`); `DATE` is `YYYY-MM-DD`, `TIME` `HH:MM:SS` and `TIMESTAMP` `YYYY-MM-DD HH:MM:SS.fff`, in UTC as Avatica sends them; binary columns are `0x` and hex; arrays become JSON text.
- `INSERT`, `UPDATE`, `DELETE` and DDL answer one row, `UPDATED` with the count.
- Avatica runs one statement per request, so several statements separated by `;` run in turn on one connection, and the grid shows the last one.
- Errors show the database's message without the Java exception chain: `user lacks privilege or object not found: NO_SUCH_COLUMN`.
- Avatica 1.30's JSON serialization cannot send a `TIMESTAMP WITH TIME ZONE` value (for example HSQLDB's `CURRENT_TIMESTAMP`); the server answers with an error. Cast it to `TIMESTAMP` or text.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. The extension takes the wrapper off and runs the cell as written, reading at most n rows (the first frame asks for n rows), so an `ORDER BY` in the cell holds and a cell that is a write or DDL still runs.

### Stop

Avatica has no cancel request. **Stop** drops the running HTTP request at once (the grid reads `Query cancelled`), then sends `closeStatement` and `closeConnection` for the run without waiting for them. What the database does then is up to its JDBC driver: HSQLDB, for one, finishes the statement on the server before it closes it, and its default locking holds DDL on the same tables until then. Other queries keep answering at once.

### Data tree

- Tables and views come from Avatica's `getTables`, under their schemas (or catalogs, for a database without schemas); a table with neither is under `(default)`. Other kinds (indexes, sequences, synonyms) are left out, and system tables and schemas only with **Show the system schemas**.
- Columns come from `getColumns`, in their order (`ORDINAL_POSITION`), with the database's type, size, scale, nullability and auto-increment. Avatica has no primary-key call; a server that sends `KEY_SEQ` with the columns (Apache Phoenix) gets its key columns marked.
- With a schema set, only that schema is read (its name is escaped as a pattern).

## Tested

- 52 unit tests against a stand-in server that answers both JSON and Protobuf: the request sequence for each serialization, the Protobuf codec (wire messages, negative varints, maps, packed fields, unknown fields, typed values), typed rows, frames and the row cap, the notebook cap, write counts, several statements, error cleaning, a wrong database login, HTTP 401 with Basic and Digest (the full Digest challenge and nonce count), a server of the other serialization, a server that is not Avatica, network errors, a lost statement, Stop (during a query, with a close that blocks, and before it starts), the Data tree with system schemas and a schema filter, the schema list, the form and the keystore.
- Live, against Avatica 1.30.0's standalone server on HSQLDB 2.7.4, with JSON and Protobuf servers and two more servers that ask for HTTP Basic (JSON) and HTTP Digest (Protobuf): 32 of 32 checks pass, 16 per serialization (a table and a view created, Test Connection, typed rows with a `BIGINT` past 2^53, `DECIMAL`, `DATE`, `TIMESTAMP`, `BOOLEAN` and `VARBINARY`, a notebook cell, clear errors, the Data tree and the schema list, frames past 1,000 rows and the 10,000-row cap, `INSERT` and `DELETE` counts, several statements, system schemas on request, one schema, Stop for a long cross join, the message for the other serialization, and the HTTP sign-in with its refusals).
- Not tested live: HTTPS (covered by unit tests), the JDBC URL with the Rosetta CLI, and Avatica servers other than the standalone one.

## Logo

`assets/logo.svg` is a plain teal tile with two arrows and the letters AV, drawn for this extension. It is not the Apache Calcite logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- avatica                # from the repository root: builds dist/rosetta-studio.avatica-<version>.zip
```
