# SnappyData for Rosetta Studio

Adds **SnappyData** (later sold as **TIBCO ComputeDB**), an in-memory SQL database with Apache Spark inside, as a database connection, through the cluster's **JDBC client port** (1527 by default, on a locator or a data server).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **SnappyData** | `snappydata` | a small Java helper in the extension with SnappyData's own JDBC client (`snappydata-jdbc_2.11` 1.3.1, bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **SnappyData SQL** (Spark SQL) in the SQL Editor and Notebooks (with **Stop**), and shows its schemas, row and column tables, views and columns with keys in the Data tree.

## Why a Java helper

SnappyData's client port speaks SnappyData's own protocol (Thrift, compact), which only SnappyData's own JDBC client speaks; there is no SnappyData client for Node. So the extension carries:

- `helper/snappydata-helper.jar`: one small Java class (source in `helper/src/studio/snappydata/SnappyDataHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`) and a `log4j2.properties` that keeps the client's logging on standard error;
- `vendor/`: SnappyData's JDBC client and the jars it needs, unchanged from Maven Central, about 6 MB (see `vendor/LICENSES.md`). The unshaded jars are used: Maven Central's single "fat" client jar (9 MB) carries native JNA libraries, which the extension does not ship.

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp <the jars> studio.snappydata.SnappyDataHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET SCHEMA` or a session setting does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8"). The helper starts Java with `--add-opens` for `java.net` and `java.nio`, which the client needs on some systems to set socket options.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.snappydata-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick SnappyData, fill in the form and press **Test Connection**.

## The cluster

A SnappyData cluster has locators, data servers and a lead (the Spark driver). Clients connect to the client port of a locator or a data server. With the `snappydatainc/snappydata` Docker image, `start all` starts one of each; the files in `conf/` say which client port each one opens, for example

```
# conf/locators
localhost -client-port=1530 -client-bind-address=0.0.0.0 -hostname-for-clients=localhost -heap-size=512m
# conf/servers
localhost -client-port=1527 -client-bind-address=0.0.0.0 -hostname-for-clients=localhost -heap-size=1536m
# conf/leads
localhost -heap-size=1536m
```

`-client-bind-address=0.0.0.0` lets other computers connect. Without authentication (the default) any user name works, and the user's name is the default schema; with LDAP authentication turned on, the user and password are checked.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `1527` | The client port of a locator or a data server. |
| User / Password | `app` / empty | Stored in Studio's keystore. The default schema is the user's name (`APP` for `app`). The password matters only when the cluster has authentication on. |
| Load balance | Off | When on, the server named here hands the connection to the cluster's least loaded data server, by the host name that server gives for clients (`hostname-for-clients`). Behind Docker, NAT or a tunnel that name and port are often not reachable from this computer, so it is off and the connection stays on the host and port given. Turn it on for a cluster whose servers this computer reaches directly. |
| Schema | empty | Optional. Set with `SET SCHEMA` at the start of each run, so unqualified names find it first. **List schemas** fills a picker from the cluster (system schemas left out). |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. Sent with each statement (`Statement.setQueryTimeout`): a statement **the store runs itself** (row tables, the catalog) is ended with `XCL52`. A query the Spark engine runs does not heed it (see Stop). |

There is no TLS option in the form.

## Writing queries

Queries are **SnappyData SQL**: Spark SQL for queries, with SnappyData's own DDL. They are sent as typed:

```sql
SELECT * FROM STUDIO_DEMO.CUSTOMERS ORDER BY ID;
SELECT STATUS, COUNT(*) AS ORDERS, SUM(AMOUNT) AS TOTAL FROM STUDIO_DEMO.ORDERS GROUP BY STATUS ORDER BY TOTAL DESC;
WITH r AS (SELECT CUSTOMER_ID, AMOUNT, ROW_NUMBER() OVER (PARTITION BY CUSTOMER_ID ORDER BY AMOUNT DESC) AS RN FROM STUDIO_DEMO.ORDERS)
SELECT * FROM r WHERE RN = 1 LIMIT 10;
CREATE TABLE APP.EVENTS (ID INT, KIND STRING, AT TIMESTAMP) USING column OPTIONS (buckets '8');
SELECT KIND, STATUS, HOST FROM SYS.MEMBERS;
```

- `LIMIT n`, `WITH`, window functions and Spark's functions work. Unquoted names fold to **upper case**; double quotes (or backticks) work for names too.
- **Row tables** (`USING row`) take primary keys and foreign keys; **column tables** (`USING column`) are for analytics. Both show in the Data tree.
- There are no databases: one cluster, with schemas (`APP` is the default).
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted or backticked name or a comment does not split); the last result is shown. A trailing `;` is fine.
- Notebooks: Studio's row-cap wrapper (`SELECT * FROM (...) AS rs_result LIMIT n`) runs as it is; a `;` at the end of the cell is dropped first.
- Errors show SnappyData's message and SQLState; the Spark engine's remote stack trace is cut off. A failed connection also shows its cause (such as `java.net.ConnectException: Connection refused`) with a hint.

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `TINYINT`, `SMALLINT`, `INTEGER`, `REAL`, `DOUBLE` as numbers; `BIGINT` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL`/`NUMERIC` as exact text (`12.50`); `BOOLEAN` as true or false.
- `DATE`, `TIME` and `TIMESTAMP` as the text the client gives (`2026-01-02`, `2026-01-02 15:00:00.0`). SnappyData reads a timestamp literal in the cluster's time zone and the client shows it in this computer's, so a timestamp can look shifted by the difference between the two.
- Spark's `STRING` columns come as `CLOB` and are shown as text (the first million characters); `BLOB` and binary as `\x` hex (the first 4,096 bytes).
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Stop tells the helper to cancel: it calls `Statement.cancel()`, answers **"Query cancelled"** at once and ends, which closes the connection (the helper is killed if it has not ended five seconds later).

- A statement **the store runs itself** (row-table and catalog statements) is cancelled in the cluster (`XCL56`). Live: a count over a catalog cross join stopped 3 s in, and two seconds later no session was running it.
- A query **the Spark engine runs** (column tables, and most SELECTs) does not heed the cancel, nor `SYS.CANCEL_STATEMENT`, nor the connection closing: **it runs on in the cluster until it ends**, and its result is thrown away. Live: a cross join over `range()` went on for minutes after Stop.

## Data tree

- Every schema except SnappyData's own (`SYS`, `SYSIBM`, `SYSCAT`, `SYSCS_DIAG`, `SYSCS_UTIL`, `SYSFUN`, `SYSPROC`, `SYSSTAT`, `NULLID`, `SQLJ`, `SNAPPY_HIVE_METASTORE`); its row, column, external, sample and other tables and views, from JDBC metadata (system tables left out).
- Columns with their types (`VARCHAR(40)`, `DECIMAL(10,2)`, `CLOB` for Spark's `STRING`), nullability and auto-increment; primary keys and foreign keys of row tables (a column table's internal row id is not shown).
- The Data tree menu's SQL uses double quotes and `LIMIT`, which SnappyData understands.

## dbt

There is no dbt adapter for SnappyData: nothing named `dbt-snappydata` or `dbt-computedb` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for SnappyData.

## Public server

There is no public SnappyData cluster to try without signing up. Use the Docker setup in `scripts/live/compose.yml` (profile `snappydata`), on the `snappydatainc/snappydata` image (Apache License 2.0).

## Tested

- 25 unit tests (descriptor, settings, validation, the bundled jars and their licenses, Java options, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop, crashes, non-JSON and timeouts, the statement splitter, the notebook wrapper, results, update counts, error hints, Test Connection, the Data tree, type labels, the schema picker; and, when a Java 11+ is present, the real helper against a closed port, writing no log files) and 4 for the form.
- Live, against a SnappyData **1.0.2.1** cluster (`snappydatainc/snappydata` Docker image: a locator, a data server and a lead): 16 of 16 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell with a trailing `;`, an error, the Data tree, the schema picker, the cluster members, row and column tables, keys, a foreign key and a view in the Data tree, Spark SQL on a column table with `WITH`, a window function and `LIMIT`, CLOB, BOOLEAN and BLOB values, several statements with a `;` in a string, a missing table and schema, Stop, the query timeout, a refused port).
- The helper ran on Java 21; it is built for Java 11.

## Logo

`assets/logo.svg` is a plain tile with the letters Sd, drawn for this extension. It is not SnappyData's or TIBCO's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/snappydata-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- snappydata        # from the repository root: builds dist/rosetta-studio.snappydata-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0, like the SnappyData client they run with; the bundled jars are Apache License 2.0 (and MIT for SLF4J), except `gemfire-trove`, which is LGPL 2.1 and bundled unchanged as its own jar (`vendor/LICENSES.md`).
