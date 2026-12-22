# Apache Phoenix for Rosetta Studio

Adds **Apache Phoenix** (SQL on Apache HBase) as a database connection, through the **Phoenix Query Server** (PQS): a self-managed cluster or a local Docker image, with no sign-in or behind a proxy that asks for a user and password, over HTTP or HTTPS.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Phoenix** | `phoenix` | The Phoenix Query Server's Avatica API, JSON over HTTP (port 8765), written with Node's `http` and `https` | None (no maintained adapter) | `jdbc:phoenix:thin:url=http://host:8765;serialization=JSON` (Phoenix's thin driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Phoenix SQL in the SQL Editor and Notebooks (with **Stop**), shows schemas, tables, views and their columns (primary-key columns marked) in the Data tree, lists schemas with the server version in the form, and gives the Rosetta CLI a JDBC URL.

## What the server needs

Studio does not talk to HBase or ZooKeeper. It needs the **Phoenix Query Server** running in front of the cluster (Phoenix's server jar in HBase's `lib`, and PQS, the `phoenix-queryserver` project, started with `queryserver.py start` or as a service), set to **JSON serialization** in its `hbase-site.xml`:

```xml
<property><name>phoenix.queryserver.serialization</name><value>JSON</value></property>
```

PQS answers in protobuf by default; then Test Connection says so and names this setting.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.phoenix-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle.
2. **Connections → Add**, pick Apache Phoenix, fill in the form and press **Test Connection**. It opens an Avatica connection and runs `SELECT 1 FROM SYSTEM.CATALOG LIMIT 1`.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The host of the Phoenix Query Server (not ZooKeeper, not an HBase node). |
| Port | `8765` | `phoenix.queryserver.http.port`. |
| Base path | empty | Only when a proxy or `phoenix.queryserver.base.path` puts the server under a path. |
| Use HTTPS | Off | On for PQS with TLS (`phoenix.queryserver.tls.enabled`) or behind an HTTPS proxy. **Trust the server certificate** accepts a self-signed certificate. |
| Sign in with | No sign-in | **User name and password**: sent as HTTP Basic and as the Avatica connection's `user` and `password`, for a server behind a proxy that asks for them or with its own authentication. SPNEGO (Kerberos) is not supported. |
| Show the SYSTEM tables | Off | Lists Phoenix's `SYSTEM` tables (`CATALOG`, `STATS`, `SEQUENCE`...) in the Data tree and the schema list. |

**List schemas** shows the schemas that hold tables or views, and the server version from Avatica's `databaseProperties` (for example `Phoenix 5.2 (Avatica 1.18.0)`).

The user name and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. Only the secrets of the chosen sign-in are kept.

Not in 0.1.0: SPNEGO/Kerberos, protobuf serialization, tenant connections (`TenantId`), and several servers with failover (behind a load balancer, turn on sticky sessions: an Avatica connection lives on one server).

## dbt

There is no maintained dbt adapter for Apache Phoenix on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

The Rosetta CLI gets `jdbc:phoenix:thin:url=<http|https>://<host>:<port>[/<path>];serialization=JSON`, the URL form of Phoenix's thin JDBC driver (`org.apache.phoenix.queryserver.client.Driver`, in `phoenix-queryserver-client`), which talks to the same server. Not tested with the Rosetta CLI.

## How queries run

Queries are **Phoenix SQL**, and results are tabular. There is no translation from another SQL dialect. Phoenix writes with `UPSERT` (there is no `INSERT` or `UPDATE`), every table has a primary key (the HBase row key), and every `SELECT` needs a `FROM`:

```sql
CREATE TABLE DEMO.TRIPS (TRIP_ID BIGINT NOT NULL PRIMARY KEY, CARRIER CHAR(2), DEP_DELAY INTEGER);
UPSERT INTO DEMO.TRIPS VALUES (1, 'AA', 5);
SELECT CARRIER, COUNT(*) AS FLIGHTS, AVG(DEP_DELAY) AS AVG_DELAY FROM DEMO.FLIGHTS GROUP BY CARRIER ORDER BY CARRIER;
```

- Each run is one Avatica connection: `openConnection`, `connectionSync` (autoCommit on, so an `UPSERT` is written at once), `createStatement`, then `prepareAndExecute` for each statement with a first frame of up to 1,000 rows, `fetch` for the next frames until the result is done or 10,000 rows are read, and `closeStatement` and `closeConnection` at the end, also after an error.
- Column types are Phoenix's own (`BIGINT`, `VARCHAR`, `CHAR`, `DECIMAL`, `DATE`, `TIMESTAMP`, `BOOLEAN`, `VARBINARY`, `UNSIGNED_*`, arrays such as `VARCHAR ARRAY`).
- Values: whole numbers past 2^53 and decimals with more than 15 digits are kept as text, every digit; `DECIMAL` is text with its column's scale (`12.50`; an expression such as `SUM` has no scale in Phoenix's answer, so it reads `12.5`); `DATE` is `YYYY-MM-DD`, `TIME` `HH:MM:SS` and `TIMESTAMP` `YYYY-MM-DD HH:MM:SS.fff`, in UTC as Phoenix stores them; `VARBINARY` is `0x` and hex; arrays become JSON text.
- `UPSERT`, `DELETE` and DDL answer one row, `UPDATED` with the count.
- Avatica runs one statement per request, so several statements separated by `;` run in turn on one connection, and the grid shows the last one.
- Errors show Phoenix's message and its code, without the Java exception chain: `Table undefined. tableName=DEMO.NOPE (ERROR 1012)`.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. The extension takes the wrapper off and runs the cell as written, reading at most n rows (the first frame asks for n rows), so an `ORDER BY` in the cell holds and a cell that is an `UPSERT` or DDL still runs.

### Stop

Avatica has no cancel request. **Stop** drops the running HTTP request at once (the grid reads `Query cancelled`), then sends `closeStatement` and `closeConnection` for the run, which close the Phoenix statement on the server and cancel its pending scans.

Seen on Phoenix 5.2.1 with HBase 2.5.10 and PQS 6.0.0: a self-join that runs 78 seconds to the end, stopped after 5 seconds, ended on the server about 30 seconds later (the region server finishes the scan call it is in, then no more are asked for; PQS logs "Iterator scheduled to be executed in Future was being cancelled"). Dropping the HTTP request alone, without closing the statement, left the query running to its end. Other queries keep answering at once while a stopped one winds down.

### Data tree

- Tables and views come from Avatica's `getTables` (from `SYSTEM.CATALOG`), under their schemas; a table without a schema is under `(default)`. Indexes and sequences are left out; `SYSTEM` tables only with **Show the SYSTEM tables**.
- Columns come from `getColumns`, in their order (`ORDINAL_POSITION`), with Phoenix's type, size and scale; primary-key columns (with `KEY_SEQ`) are marked and not nullable, and each other column carries its HBase column family as a property.

## Tested

- 32 unit tests against a stand-in Query Server (the transport answers Avatica JSON the way PQS does): the request sequence and autoCommit, Basic sign-in and TLS settings, typed values (DATE, TIME, TIMESTAMP, DECIMAL with scale, VARBINARY, arrays, numbers past 2^53), frames and the row cap, the notebook cap, UPSERT counts, several statements, errors and their cleaning, 401/403, a protobuf server, a server that is not PQS, network errors, a lost statement, Stop (during a query and before it starts), the Data tree with primary keys and SYSTEM tables, the schema list with the version, the form and the keystore.
- Live, against Phoenix 5.2.1 on HBase 2.5.10 (standalone) with Phoenix Query Server 6.0.0 in a local Docker image: 13 of 13 checks pass (a table and a view created, Test Connection, typed rows with a `BIGINT` past 2^53, `DECIMAL`, `DATE`, `TIMESTAMP` and `BOOLEAN`, a notebook cell that keeps its `ORDER BY`, clear errors with Phoenix codes, the Data tree with the primary key and the view, the schema list without `SYSTEM`, `UPSERT` and `DELETE` counts, frames past 1,000 rows and the 10,000-row cap, several statements, `SYSTEM` tables on request, and Stop for a long self-join).
- Not tested: HTTPS and a sign-in against a real proxy (both are covered by unit tests), the JDBC URL with the Rosetta CLI, and a cluster of several nodes. No free public Phoenix Query Server for testing was found.

## Logo

`assets/logo.svg` is a plain tile with three stacked bars and the letters PX drawn for this extension. It is not the Apache Phoenix logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- phoenix                # from the repository root: builds dist/rosetta-studio.phoenix-<version>.zip
```
