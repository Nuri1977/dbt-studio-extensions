# ksqlDB for Rosetta Studio

Adds **ksqlDB** (streaming SQL on Apache Kafka) as a connection to browse and query, over ksqlDB's REST API: streams, tables and Kafka topics in the Data tree, pull queries and push queries in the SQL Editor and Notebooks.

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **ksqlDB** | `ksqldb` | ksqlDB's REST API with Node's `http`, `https` and `http2`: `/query-stream` for `SELECT` and `PRINT`, `/close-query` to end a push query, `/ksql` for every other statement, `/info` for the version | ksqlDB SQL | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs ksqlDB SQL in the SQL Editor and Notebooks (with **Stop**), and shows streams, tables and topics in the Data tree. There is no dbt profile and no Rosetta JDBC URL.

## The server

Studio talks to the ksqlDB server's REST API (`listeners`, port 8088 by default). Nothing has to be switched on: a server started with `KSQL_LISTENERS=http://0.0.0.0:8088` and `KSQL_BOOTSTRAP_SERVERS=<kafka>:9092` is ready. With the `ksqldb-server` Docker image: `-e KSQL_LISTENERS=http://0.0.0.0:8088 -e KSQL_BOOTSTRAP_SERVERS=kafka:9092 -p 8088:8088`.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.ksqldb-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle.
2. **Connections → Add**, pick ksqlDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Without `http://`. |
| Port | `8088` | ksqlDB's REST API port. |
| Use HTTPS | Off | For a server listening on `https://`. **Trust the server certificate** then accepts a self-signed one. |
| User, Password | empty | Optional: sent as Basic auth, for a server with HTTP Basic authentication, or an API key and secret. Empty: no `Authorization` header. |
| Push queries start from | The earliest record | `auto.offset.reset` for push queries and `PRINT`: **earliest** shows what the topic holds, then new records; **latest** only new records. |
| Push query rows | `100` | A push query (`EMIT CHANGES`) or `PRINT` stops after this many rows... |
| Push query seconds | `10` | ... or after this many seconds, with the rows that came. |

The user name and password also go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), as on other connections. **Test Connection** reads `/info` and runs `SHOW STREAMS` (which checks the sign-in). **Check server** shows the version, service id, Kafka cluster and the number of streams and tables.

## Writing queries

The editor takes **ksqlDB SQL**. Unquoted names are folded to upper case; quote others with `` `backticks` ``; strings use `'single'` quotes. Streams and tables are named alone, without a schema.

**Pull queries** read the current state and end:

```sql
SELECT * FROM flights_by_carrier;                      -- a table: one row per key
SELECT * FROM flights_by_carrier WHERE carrier = 'AA'; -- a lookup by key
SELECT * FROM flights;                                 -- a stream: what its topic holds
```

**Push queries** follow new rows; Studio ends them after the connection's row or time limit, or on Stop:

```sql
SELECT flight_id, carrier, dep_delay FROM flights EMIT CHANGES;
SELECT * FROM flights WHERE dep_delay > 10 EMIT CHANGES LIMIT 5;  -- LIMIT goes after EMIT CHANGES
SELECT carrier, COUNT(*) FROM flights GROUP BY carrier EMIT CHANGES;
```

**Statements**:

```sql
SHOW STREAMS; SHOW TABLES; SHOW TOPICS; SHOW QUERIES;
DESCRIBE flights;
PRINT 'flights' FROM BEGINNING LIMIT 10;
SET 'auto.offset.reset' = 'latest';
CREATE STREAM ... WITH (KAFKA_TOPIC='...', VALUE_FORMAT='JSON');
INSERT INTO flights (flight_id, carrier) VALUES ('XX1', 'XX');
```

- Several statements separated by `;` run one after another; the last result is shown. `SET 'property' = 'value'` and `UNSET 'property'` change the properties of the statements after them in the same run (as in ksqlDB's own CLI), such as `auto.offset.reset`. Statements that change the server (`CREATE`, `DROP`, `INSERT`) wait for each other.
- `SELECT` and `PRINT` go to `/query-stream`; every other statement goes to `/ksql`, and its answer becomes rows: `SHOW STREAMS` and `SHOW TABLES` one row per source, `SHOW TOPICS` name and partitions, `SHOW QUERIES` id, type, state, sinks and statement, `DESCRIBE` one row per column with its type and `KEY`, `CREATE` and `DROP` the status and message.
- `CREATE STREAM|TABLE ... AS SELECT` starts a **persistent query** that runs on the server until you `TERMINATE` it. The extension never terminates a query itself.
- The Data tree menu's SQL works: Studio writes `SELECT * FROM STREAMS.FLIGHTS LIMIT 100`, and the extension takes the `STREAMS.` or `TABLES.` off (ksqlDB names have no schema). For a topic, it runs `PRINT 'topic' FROM BEGINNING LIMIT 100`; a topic has no columns for other SQL until a stream is made on it.

## Results

- Columns are named and typed as ksqlDB sends them (`STRING`, `INTEGER`, `BIGINT`, `DOUBLE`, `DECIMAL(10, 2)`, `BOOLEAN`, `TIMESTAMP`, `DATE`, `TIME`, `BYTES`, `ARRAY<...>`, `MAP<...>`, `STRUCT<...>`).
- `BIGINT` values past 2^53 are shown as exact text; `STRUCT`, `MAP` and `ARRAY` values as JSON text; `TIMESTAMP` as `2026-12-01T08:00:00.000`, `BYTES` in base64, as ksqlDB sends them.
- `PRINT` gives `rowtime`, `key`, `value` (the record as text) and `partition`.
- A pull query shows at most 10,000 rows. A push query and `PRINT` show at most the connection's push row limit (100 by default) and run at most its time limit (10 seconds by default), then the query is ended and the rows that came are shown.
- Notebooks: Studio's row cap (`SELECT * FROM (...) AS rs_result LIMIT n`) is taken off a cell (ksqlDB has no subqueries), and a `SELECT` without its own `LIMIT` gets `LIMIT n` (after `EMIT CHANGES`, where ksqlDB wants it).

## Stop

`/query-stream` runs over HTTP/2. **Stop**, like the row and time limits, sends `/close-query` with the query's id on the same connection and then closes the stream; the grid answers "Query cancelled". A push query stopped before ksqlDB has sent its first line (the one with the query id) is closed as soon as that line comes, at most 5 seconds later. Checked live: the push query is gone from `SHOW QUERIES` right after Stop, and the persistent queries keep running.

A server (or proxy) without HTTP/2 is read over HTTP/1.1; there the request is dropped to end a query, since ksqlDB refuses `/close-query` over HTTP/1.1 ("On wrong context or worker"). ksqlDB ends such a dropped query too, but was seen to list it in `SHOW QUERIES` for up to a minute.

## Data tree

- **STREAMS**: each stream as a table, its columns with their ksqlDB types; key columns carry `columnProperties` `key: true`.
- **TABLES**: each table as a view (it is kept up to date from its source), its key columns marked as the primary key.
- **TOPICS**: the Kafka topics, with the columns `PRINT` gives (`rowtime`, `key`, `value`, `partition`). Internal topics (names starting with `_`) are left out.
- From `SHOW STREAMS EXTENDED`, `SHOW TABLES EXTENDED` and `SHOW TOPICS`.

## dbt

There is no dbt adapter for ksqlDB, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: the Rosetta CLI does not list ksqlDB among its databases.

## Tested

- 27 unit tests with a stand-in for the REST API (pull and push queries, the row and time limits, Stop before and after the first line with `/close-query`, the HTTP/1.1 fallback, big integers, `PRINT`, `SET`, statements in a run, the notebook cap, the Data tree menu's SQL, `/ksql` answers, errors, the Data tree, Check server, the form).
- Live, against ksqlDB 0.29.0 (the `ksqldb-server` Docker image with Apache Kafka 3.8.1 in KRaft mode): 15 of 15 checks pass (check data with a `BIGINT` past 2^53 and a persistent aggregate, Test Connection, typed rows, a notebook cell, an error, the Data tree, Check server, a pull query on the table, a push query ended by the row limit and by the time limit and gone from `SHOW QUERIES`, a notebook push query, `DESCRIBE`, the Data tree with keys and topics, the Data tree menu's SQL for a stream and a topic, Stop with the persistent query still running).
- Not tested with HTTPS or Basic authentication on a live server. No free public ksqlDB server without sign-up was found.

## Logo

`assets/logo.svg` is a neutral mark drawn for this extension. It is not the ksqlDB logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- ksqldb            # from the repository root: builds dist/rosetta-studio.ksqldb-<version>.zip
```
