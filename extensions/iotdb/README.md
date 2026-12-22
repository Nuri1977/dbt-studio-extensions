# Apache IoTDB for Rosetta Studio

Adds **Apache IoTDB** (a time-series database for IoT data) as a connection to browse and query, over IoTDB's REST service: the **tree model** of every IoTDB version (databases such as `root.demo`, devices, timeseries) and the **table model** of IoTDB 2.x (databases, tables, TAG / ATTRIBUTE / FIELD columns).

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **Apache IoTDB** | `iotdb` | IoTDB's REST service with Node's `http` and `https`: `/rest/v2/query` and `/rest/v2/nonQuery` (tree model), `/rest/table/v1/query` and `/nonQuery` (table model) | IoTDB SQL | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs IoTDB SQL in the SQL Editor and Notebooks (with **Stop**), and shows devices with their timeseries, or tables with their columns, in the Data tree. There is no dbt profile and no Rosetta JDBC URL.

## The server

IoTDB's REST service is off by default. Switch it on in `conf/iotdb-system.properties` (IoTDB 2.x; older 1.x releases: `conf/iotdb-common.properties`) and restart the DataNode:

```properties
enable_rest_service=true
rest_service_port=18080
```

With the `apache/iotdb` Docker image, lower-case environment variables are written into that file on start: `-e enable_rest_service=true -e rest_service_port=18080 -p 18080:18080`. The 6667 port is the session (Thrift) port of IoTDB's own clients; Studio does not use it.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.iotdb-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle.
2. **Connections → Add**, pick Apache IoTDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Without `http://`. |
| REST port | `18080` | The REST service's port, not the 6667 session port. |
| Use HTTPS | Off | For a REST service started with `enable_https=true`. **Trust the server certificate** then accepts a self-signed one. |
| User | `root` | Sent with the password as Basic auth. |
| Password | empty | `root` on a new server. |
| Data model | Tree | **Tree**: IoTDB SQL on paths (REST API v2, every IoTDB with the REST service). **Table**: the table model of IoTDB 2.x (`/rest/table/v1`). |
| Database | empty | Optional. **List databases** fills a picker with the databases of the chosen model (IoTDB's own, such as `information_schema` and `root.__system`, left out). Tree model: show only this database (such as `root.demo`) in the Data tree. Table model: the database every statement runs in, as `USE` would set it. |

The user name and password also go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), as on other connections. **Test Connection** runs `SHOW VERSION` and, when a database is set, checks that it exists.

## Writing queries

The editor takes **IoTDB SQL**, IoTDB's own SQL dialect, in the model of the connection.

**Tree model**: a database such as `root.demo` holds devices (`root.demo.room1`), and each device holds timeseries (measurements) such as `root.demo.room1.temperature`.

```sql
SELECT temperature, humidity FROM root.demo.room1 ORDER BY time DESC;
SELECT * FROM root.demo.** ALIGN BY DEVICE;
SELECT avg(temperature) FROM root.demo.room1 GROUP BY ([2026-12-01T08:00:00, 2026-12-01T09:00:00), 10m);
SELECT LAST * FROM root.demo.room1;
SHOW DEVICES root.demo.**;
SHOW TIMESERIES root.demo.**;
```

**Table model** (IoTDB 2.x):

```sql
SELECT time, room, temperature FROM sensor_readings WHERE room = 'room1' ORDER BY time DESC;
SELECT room, avg(temperature) AS avg_temp FROM sensor_readings GROUP BY room;
SHOW TABLES;
DESC sensor_readings;
```

- Several statements separated by `;` run one after another; the last result is shown. (The REST API takes one statement a request.) In the table model, `USE <database>` changes the database of the statements after it in the same run.
- Comments (`--` and `/* */`) are taken out before a statement is sent: IoTDB's parser takes none.
- Statements that answer rows (`SELECT`, `SHOW`, `COUNT`, `LIST`, `EXPLAIN`, `DESC`) go to `/query`; any other statement (`INSERT`, `CREATE TIMESERIES`, `DELETE`, ...) goes to `/nonQuery` and is answered with one row, `result: OK`. The connection runs what the user's IoTDB account may run.
- The Data tree menu's SQL works in the tree model: Studio writes a device as `` `root.demo`.room1 ``, and the extension puts the path back together (`root.demo.room1`), since no node of IoTDB can be named `root.demo`.

## Results

- **Tree model**: the REST API v2 answers column by column (one list of values for each column, the times apart). They are turned into rows: a `SELECT` gets a first column **Time**, then one column per expression (`root.demo.room1.temperature`, or the measurement name with `ALIGN BY DEVICE`, which adds `Device`); an aggregation without `GROUP BY` time has no Time column; a `SHOW` has its own columns.
- **Table model**: rows as IoTDB sends them.
- Column types are IoTDB's (`BOOLEAN`, `INT32`, `INT64`, `FLOAT`, `DOUBLE`, `TEXT`, `STRING`, `DATE`, `BLOB`, `TIMESTAMP`).
- Times (the Time column and `TIMESTAMP` values) are ISO text in UTC with the server's precision: `2026-12-01T08:00:00.000Z` for milliseconds, 6 or 9 fraction digits for `timestamp_precision=us` or `ns` (read once per server from `SHOW VARIABLES`). `DATE` values come as `2026-12-01`, `BLOB` as `0xcafe`. `INT64` values past 2^53 are shown as exact text.
- At most 50,000 rows: a `SELECT` without its own `LIMIT` gets `LIMIT 50000` (in the tree model before `SLIMIT` and `ALIGN BY`, where IoTDB wants it), and other statements are sent with `row_limit=50000`; IoTDB refuses a longer answer (`Dataset row size exceeded`), and the message asks for a `LIMIT`.
- Notebooks: Studio's row cap (`SELECT * FROM (...) AS rs_result LIMIT n`) is taken off a cell (the tree model has no subqueries) and put on the query itself as `LIMIT n`, so an `ORDER BY time DESC` keeps its order; the rows are cut to `n`.

## Stop

IoTDB keeps running a query whose HTTP request is dropped (checked live: it stays in `SHOW QUERIES`). So **Stop** reads `SHOW QUERIES`, finds the running statement by its text, ends it with `KILL QUERY '<query id>'`, and then drops the request, so the grid answers "Query cancelled" at once. Checked live: the query is gone from `SHOW QUERIES` right after Stop. (IoTDB also ends a query by itself after its query timeout, 60 seconds by default.)

## Data tree

- **Tree model**: each database is a schema; each device is a table, named by its path under the database (`room1` of `root.demo`; a timeseries directly under the database makes a table named after the database's full path). Its columns are **Time** (`TIMESTAMP`, role `time`) and the device's timeseries in name order with their data types; `columnProperties` carry `role` (`time` or `field`), `encoding`, `compression`, an `alias` and `view` for a view timeseries. From `SHOW DATABASES` and `SHOW TIMESERIES <database>.**`.
- **Table model**: each database is a schema with its tables and views, from `information_schema.tables` and `information_schema.columns`; each column carries its category as `role` (`time`, `tag`, `attribute`, `field`).
- IoTDB has no primary or foreign keys.

## dbt

There is no dbt adapter for IoTDB, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: the Rosetta CLI does not list IoTDB among its databases.

## Tested

- 29 unit tests with a stand-in for the REST service (sign-in, the column-oriented tree answers and table model rows, times in ms, us and ns, big integers, statements without rows, comments, the row cap and notebook cap, the Data tree menu's SQL, Stop with `KILL QUERY` in both models, errors, the Data tree of both models, the picker, the form).
- Live, against Apache IoTDB 2.0.12 (the `apache/iotdb` Docker image, standalone, REST service on): 14 of 14 checks pass (check data with an `INT64` past 2^53, Test Connection, typed rows, a notebook cell with `ORDER BY time DESC`, an error, the Data tree, the picker, the Data tree menu's SQL, `ALIGN BY DEVICE` with a notebook cap, `SHOW`, aggregations, an empty answer keeping its columns, statements without rows, a wrong password, Stop on a long `GROUP BY` query checked in `SHOW QUERIES`, and the table model: typed rows, notebook cap, `USE`, the Data tree with categories, the picker, an error).
- Not tested against IoTDB 1.x or the commercial TimechoDB. No free public IoTDB server without sign-up was found.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not the Apache IoTDB logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- iotdb             # from the repository root: builds dist/rosetta-studio.iotdb-<version>.zip
```
