# CUBRID for Rosetta Studio

Adds **CUBRID** (tested with 11.4) as a database connection: a self-managed server or the `cubrid/cubrid` Docker image, through its broker.

| Tile | Type | Queries run through | dbt adapter |
|---|---|---|---|
| **CUBRID** | `cubrid` | The CUBRID broker and its CAS protocol (the broker port, 33000 by default), written in plain JavaScript with Node's `net` | None (no adapter on PyPI) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs CUBRID SQL in the SQL Editor and Notebooks (with **Stop**), shows tables and views with their columns and keys in the Data tree, and lists the database's users in the form to limit the tree to some owners.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.cubrid-<version>.zip` from this repository's `dist/` folder, and switch it on. There is no driver to install and no Java: the broker protocol is written in the extension itself.
2. **Connections → Add**, pick CUBRID, fill in the form and press **Test Connection**. It opens the database through the broker and runs `SELECT 1 FROM db_root`.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The machine that runs the CUBRID broker. |
| Port | `33000` | The broker port (`BROKER_PORT` of a broker in `cubrid_broker.conf`; in the default file `BROKER1` uses 33000 and `query_editor` 30000). |
| Database | `demodb` | The database name only, as in `databases.txt`. The database server must be running (`cubrid server start <db>`). |
| User | `dba` | A CUBRID user. Unqualified table names belong to this user. |
| Password | (empty) | Stored in Studio's keystore (`db-password-<name>`), never in `main.conf`. |
| Owners in the Data tree | (all) | A comma-separated list of owners, such as `dba, sales`. **List owners** shows the users of the database (`db_user`) to pick from. |
| Query timeout (seconds) | (none) | Under **Advanced settings**. Sent with each statement; the server ends a statement that runs longer. |

Not in 0.1.0: broker lists with failover (`altHosts`), SSL to the broker (`SSL=ON` brokers), and the shard brokers.

## dbt

There is no dbt adapter for CUBRID on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## How queries run

Queries are **CUBRID SQL**, the database's own dialect, and results are tabular. There is no translation from another SQL dialect.

- The extension speaks the broker's CAS protocol (version 7, big-endian over TCP), written after the BSD-licensed CUBRID JDBC driver's source: the broker handshake (when the broker names another port, the client moves to it), opening the database with the user and password, then `PREPARE`, `EXECUTE` (with the query timeout), `FETCH` in batches of up to 1,000 rows, `READ_LOB` for `CLOB` and `BLOB` values, and closing each statement handle. Each run opens its own connection with auto-commit on and closes it afterwards.
- Values: `INTEGER`, `SMALLINT`, `FLOAT`, `DOUBLE` and `MONETARY` are numbers; `BIGINT` is a number, or text with every digit outside JavaScript's safe range; `NUMERIC` is text with its scale (`12.50`); `DATE` is `YYYY-MM-DD`, `TIME` `HH:MM:SS`, `TIMESTAMP` `YYYY-MM-DD HH:MM:SS` and `DATETIME` with milliseconds; the `...TZ` and `...LTZ` types show the server's wall-clock time with its zone (`2026-07-02 03:04:05 Europe/Skopje CEST`) as CUBRID sends them; `BIT` and `BIT VARYING` are `0x` and hex; `SET`, `MULTISET` and `LIST` read `{1, 2}`; `ENUM` and `JSON` are text; an object reference reads `OID:@page|slot|volume`; `CLOB` is text and `BLOB` hex, up to 64 KB each (longer values end with their size).
- `INSERT`, `UPDATE`, `DELETE` and `MERGE` answer the number of rows changed; DDL answers none.
- Several statements separated by `;` run in turn on one connection (strings, quoted names, `[brackets]` and comments respected), and the grid shows the last one.
- Results stop at 10,000 rows.
- Errors show CUBRID's message and its error code, as in `Syntax: Unknown class "dba.nosuch". ... (CUBRID error -493)`, with a hint for a wrong password, a database whose server is not running, a closed port or a timeout.

```sql
SELECT carrier, COUNT(*) AS flights, AVG(delay_minutes) AS avg_delay
FROM flights
GROUP BY carrier
ORDER BY avg_delay DESC
LIMIT 5;
```

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. The extension takes the wrapper off and runs the cell as written, fetching at most n rows, so an `ORDER BY` in the cell holds and a cell that is not a `SELECT` (`SHOW TABLES`, `DESC t`) still runs.

### Stop

**Stop** answers at once (the grid reads `Query cancelled`), then asks the broker, on a second connection, to cancel the running statement of that connection's CAS process (the broker's own cancel request with the process id it gave when the database was opened), and closes the connection. Seen on 11.4: the server ends the statement within about a second ("Has been interrupted") and the CAS process is free again.

### Data tree

- Tables and views come from `db_class` (system classes and the partitions of partitioned tables left out), under their owners in lower case (`dba`, `sales`...). **Owners in the Data tree** limits the list.
- Columns come from `db_attribute` in their order, with CUBRID's type names (`VARCHAR(40)`, `NUMERIC(10,2)`, `STRING`, `BIT VARYING(16)`, `SET OF VARCHAR`...), nullability and `AUTO_INCREMENT` (from `db_serial`).
- Primary keys come from `db_index` and `db_index_key`; foreign keys from `SHOW CREATE TABLE` of the tables that have one.

## Tested

- 30 unit tests against a stand-in broker on a local socket that speaks the CAS protocol: the handshake and its bytes, moving to another port, a refused broker and refused sign-ins, the values of each type (`BIGINT` past 2^53, `NUMERIC`, the time types with zones, bits, collections, OIDs, LOBs through `READ_LOB`, values of `CALL` results, unknown types), fetching and the row cap, the notebook cap, several statements, errors and hints, the query timeout, Stop's cancel request, the Data tree and owner picker, the form and the keystore.
- Live, against `cubrid/cubrid:11.4` (CUBRID 11.4.7.1995) in Docker: 15 of 15 checks pass (a table created, Test Connection, typed rows with a `BIGINT` past 2^53, `NUMERIC`, `DATETIME`, `SET`, `BIT VARYING` and `CLOB`, a notebook cell that keeps its `ORDER BY` and one cut to its cap, `SHOW TABLES` in a notebook, clear errors, a wrong password and a missing database with hints, the Data tree with CUBRID types and the primary key, the owner picker and the owner filter, fetching past the first batch and the 10,000-row cap, several statements, the query timeout, and Stop for a long cross join, after which the next query runs at once).
- No free public CUBRID server for testing was found.

## Logo

`assets/logo.svg` is a plain blue tile with the letters CU drawn for this extension. It is not the CUBRID logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- cubrid                 # from the repository root: builds dist/rosetta-studio.cubrid-<version>.zip
```
