# DolphinDB for Rosetta Studio

Adds **DolphinDB**, the time-series database, as a database connection: a single node or a data node of a cluster, on its API port (8848 by default).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **DolphinDB** | `dolphindb` | a small Java helper in the extension with DolphinDB's own Java API (`dolphindb-javaapi` 3.00.6.1, bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **DolphinDB script and SQL** in the SQL Editor and Notebooks (with **Stop**, which cancels the job on the server), and shows its DFS databases, their tables and columns, and the shared in-memory tables in the Data tree.

## Why a Java helper

DolphinDB answers over its own binary API protocol, with many data forms (scalar, vector, pair, matrix, set, dictionary, table) and types (temporal types down to nanoseconds, `SYMBOL`, `DECIMAL32/64/128`, `UUID`, `IPADDR`, `INT128`, array vectors and more). DolphinDB's own API libraries decode all of them. Of those:

- the JavaScript API (npm `dolphindb`) talks over a WebSocket, which the Node inside Studio does not have built in, and its helper library adds methods to JavaScript's built-in prototypes, which an extension must not do inside Studio;
- the Java API (Maven `com.dolphindb:dolphindb-javaapi`, Apache-2.0) is plain Java, needs only the SLF4J logging facade, and is the base of DolphinDB's own JDBC driver.

So the extension carries:

- `helper/dolphindb-helper.jar`: one small Java class (source in `helper/src/studio/dolphindb/DolphinDBHelper.java`, built for Java 11 by `helper/build.sh`);
- `vendor/dolphindb-javaapi-3.00.6.1.jar`, `vendor/slf4j-api-2.0.7.jar` and `vendor/slf4j-nop-2.0.7.jar`, unchanged from Maven Central (see `vendor/LICENSES.md`). No native code is bundled.

The helper uses the Java API directly rather than DolphinDB's JDBC driver: a DolphinDB run may answer with a vector, a dictionary or a matrix, not only a table, and the Java API gives each of those as it is.

For each request (Test Connection, a run, the Data tree) Studio starts `java -cp <the four jars> studio.dolphindb.DolphinDBHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it and the round trip take about 0.15 seconds on a local server. Each request signs in on its own connection, so **each run is its own session**: a variable defined in one run is gone in the next (put the statements in one run, or `share` a table, which lives on the server).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.dolphindb-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick DolphinDB, fill in the form and press **Test Connection**.

## The server

The community edition runs in Docker with its free built-in licence (2 cores, 8 GB per node):

```
docker run -d --name dolphindb -p 8848:8848 dolphindb/dolphindb:v3.00.6.4
```

A new server has the user `admin` with the password `123456`; change it (`changePwd`) on anything but a throwaway test server.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `8848` | The single node, or a data node or compute node of a cluster (its own port). Not a `ws://` or `http://` address. |
| User / Password | `admin` / empty | Stored in Studio's keystore. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. A job that runs longer is **cancelled on the server** (as Stop does), and the run answers "Query timeout: the job ran longer than n s and was cancelled on the server". |

There is no SSL option in the form; DolphinDB's API port has none unless the server is set up for it.

## Writing queries

Queries are **DolphinDB script**, which includes DolphinDB's SQL, sent as typed:

```
select * from loadTable("dfs://studio_demo", "trades") where date = 2026.12.15 order by time;
select sym, count(*) as trades, avg(price) as avg_price, sum(qty) as volume from loadTable("dfs://studio_demo", "trades") group by sym order by volume desc;
select last(price) from loadTable("dfs://studio_demo", "trades") group by sym, date;
select * from live_ticks;
getClusterDFSDatabases();
schema(loadTable("dfs://studio_demo", "trades")).colDefs;
```

- A **DFS table is read with `loadTable("dfs://<database>", "<table>")`**; a database is not a schema name in DolphinDB. A shared in-memory table is used by its name.
- Function names are **case-sensitive and lower case** (`count`, `sum`, `avg`); SQL keywords may be any case. An upper-case `COUNT` gets DolphinDB's error plus that hint.
- Strings are `"text"` (or `` `symbol ``); a column whose name is a keyword is written `_"date"`. Dates are `2026.12.15`, timestamps `2026.12.15T09:30:00.000`.
- A run may hold several statements (separated by `;` or new lines): DolphinDB runs all of them and the **value of the last one** is shown. A run whose last statement has no value (an assignment, `share`, `append!`) shows no rows.
- Notebooks: Studio's row-cap wrapper is taken off, and the helper reads at most that many rows of the cell's own result, whatever kind of value it is.

## Results

- A **table** as its columns, with DolphinDB's type names (`TIMESTAMP`, `SYMBOL`, `DECIMAL64`, `INT[]` for an array vector).
- Any other value as rows: a **scalar** as one row in a column `value`; a **vector**, pair or set one row per item; a **tuple** (`(1, "a", 2.5)`) one row per item; a **dictionary** as `key` and `value`; a **matrix** as its columns (`#0`, `#1` or its column labels), with its row labels first when it has them.
- `BOOL` as true or false; `CHAR`, `SHORT`, `INT` as numbers; `LONG` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `FLOAT`, `DOUBLE` as numbers; `DECIMAL32/64/128` as exact text (`1.50`).
- Temporal values in ISO order with every digit kept and no time zone applied: `DATE` `2026-12-15`, `MONTH` `2026-12`, `TIME` `09:30:00.000`, `MINUTE` `09:30`, `TIMESTAMP` `2026-12-15 09:30:00.123`, `NANOTIMESTAMP` `2026-12-15 09:30:00.000000001`, `DATEHOUR` `2026-12-15 09:00`.
- DolphinDB's null as null. `UUID`, `IPADDR`, `INT128`, `COMPLEX`, `POINT` and nested values (an array vector's row, a tuple inside a cell) as DolphinDB's text.
- At most 10,000 rows per run: a table comes in blocks of 8,192 rows and the helper stops reading once it has 10,000 (the rest is not transferred).

## Stop

Stop tells the helper to cancel. The helper signs in on a **second connection** with the same login, cancels this session's running job (`cancelConsoleJob` on the `rootJobId` that `getConsoleJobs()` lists for the session), answers **"Query cancelled"** at once and ends (it is killed if it has not ended eight seconds later). DolphinDB stops a cancelled job at its next check, between the tasks of a query or the steps of a loop. Live: a loop of 300 million steps was stopped 2 seconds in, the answer came at once, and `getConsoleJobs()` listed no job of it afterwards. A `sleep` or a single long call into a plugin runs to its end on the server; its result is thrown away.

## Data tree

- Each **DFS database** the user can see (`getClusterDFSDatabases()`) is a schema named by its path, such as `dfs://studio_demo`; under it its tables (`getTables`), with their columns and DolphinDB types in order (`schema(loadTable(...)).colDefs`, for example `DECIMAL64(2)`).
- The **shared in-memory tables** (`objs(true)`, stream tables too) are under `(shared)`.
- One request reads the whole tree in one script on the server. A database or table the user may not read is left out.
- The Data tree menu's SQL (select rows, count rows, distinct values, count by value, insert template) is turned into DolphinDB's before it runs: `"dfs://studio_demo".trades` becomes `loadTable("dfs://studio_demo", "trades")`, `"(shared)".live_ticks` becomes `live_ticks`, `COUNT(*)` becomes `count(*)`, and a quoted keyword column such as `"date"` becomes `_"date"`. Anything typed without such a name is sent as typed.
- DolphinDB has no SQL views and no foreign keys; partitioning columns are not shown as keys. DolphinDB 3's catalogs (`catalog.schema.table`) are not shown separately: their tables are the DFS tables listed under their databases.

## dbt

There is no dbt adapter for DolphinDB: nothing named `dbt-dolphindb` (or similar) is on PyPI, and no maintained adapter exists that works with current dbt Core. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for DolphinDB.

## Public server

There is no public DolphinDB server to try without signing up. Use the Docker image above (or `scripts/live/compose.yml`, profile `dolphindb`).

## Tested

- 25 unit tests: 21 for the main half (descriptor, settings, validation, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop, crashes, non-JSON and timeouts, the notebook cap, the Data tree menu's SQL, results, empty runs, error clean-up and hints, Test Connection, the Data tree; the bundled jars hold no native code; and, when a Java 11+ is present, the real helper against a closed port) and 4 for the form.
- Live, against DolphinDB **3.00.6.4** (community edition, Docker image `dolphindb/dolphindb:v3.00.6.4`, single node): 14 of 14 checks pass (check data in a partitioned DFS table and a shared table, Test Connection, typed rows with an exact 64-bit id, a decimal, a timestamp and a null, a notebook cell, an error, the Data tree with column types and the shared table, the Data tree menu's SQL for a DFS and a shared table, script values (vector, month vector, pair, dictionary, matrix, tuple, no value, several statements), the notebook cap and the 10,000-row limit, the `COUNT` hint, Stop with the job gone from the server, the query timeout, a wrong password and a closed port).
- The helper ran on Java 21; it is built for Java 11.

## Logo

`assets/logo.svg` is a plain tile with the letters DDB over a line chart, drawn for this extension. It is not DolphinDB's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/dolphindb-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- dolphindb         # from the repository root: builds dist/rosetta-studio.dolphindb-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0, like the DolphinDB Java API they run with; the bundled DolphinDB Java API is Apache License 2.0 and SLF4J is MIT (`vendor/LICENSES.md`).
