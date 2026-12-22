# Mimer SQL for Rosetta Studio

Adds **Mimer SQL** (version 11, including the free Mimer SQL Experience edition) as a database connection, over Mimer's own network protocol (TCP port 1360).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Mimer SQL** | `mimersql` | a small Java helper in the extension with **Mimer's JDBC driver, which you download** (not bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **Mimer SQL** (Mimer's own SQL dialect, close to the SQL standard) in the SQL Editor and Notebooks (with **Stop**), and shows its schemas, tables, views and columns with keys in the Data tree.

## Why a Java helper, and why the driver is not bundled

Mimer SQL's server speaks a protocol of its own, which only Mimer's own client libraries speak: the **Mimer JDBC driver** (pure Java) and the native **Mimer SQL C API**. The Node bindings Mimer publishes (`@mimersql/node-mimer`) need a native Mimer SQL client installation, so they cannot be bundled into an extension that installs as it is. So the extension carries:

- `helper/mimersql-helper.jar`: one small Java class (source in `helper/src/studio/mimersql/MimerHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`).

The **Mimer JDBC driver is not inside the extension**. It is published on Maven Central (`com.mimer.jdbc:mimjdbc`) under the "Mimer SQL Developer License for JDBC", and the jar itself says "Copyright (c) Mimer Information Technology AB. All Rights Reserved"; that licence does not clearly allow passing the driver on, so you download it yourself:

1. Download **`mimjdbc-11.0.4.jar`** from Maven Central: <https://repo1.maven.org/maven2/com/mimer/jdbc/mimjdbc/11.0.4/mimjdbc-11.0.4.jar> (SHA-1 `524287334199c3f8ea8e9729fc60233fc9a57bfc`, as published next to it). A Mimer SQL installation also carries the driver as `mimjdbc3.jar` (on Linux `/usr/lib64/mimjdbc3.jar`).
2. In the connection form, open **Advanced settings** and set **JDBC driver jar** to that file (or to the folder holding it). When the setting is empty, `/usr/lib64/mimjdbc3.jar` and `/usr/lib/mimjdbc3.jar` of a Mimer SQL installation are used if they exist; otherwise Test Connection says where to get the driver.

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp <helper jar>:<driver jar> studio.mimersql.MimerHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET SCHEMA` or an uncommitted change does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.mimersql-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed, and download the Mimer JDBC driver (above).
3. **Connections → Add**, pick Mimer SQL, fill in the form (with **JDBC driver jar** under Advanced settings) and press **Test Connection**.

## The server

The official Docker image runs Mimer SQL Experience with its free licence (which allows **two signed-in users at a time**):

```
docker run -d --name mimersql -p 1360:1360 -e MIMER_SYSADM_PASSWORD=<password> mimersql/mimersql_v11.0:latest
```

The database is `mimerdb`, the user `SYSADM`. Tables live in **databanks**: `CREATE DATABANK demobank;` then `CREATE TABLE ... IN demobank`.

The Mimer server opens its TCP listener as an IPv6 (dual-stack) socket. On a Docker host whose kernel has IPv6 switched off entirely, the server logs `socket: [EAFNOSUPPORT]` and takes no TCP connections (Test Connection then says the handshake failed). `scripts/live/compose.yml` (profile `mimersql`) works around that for the live tests (see `scripts/live/README.md`); normal hosts need nothing.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `1360` | The server; the port is `TCPPort` in the database's `multidefs`. |
| Database | `mimerdb` | The name the server knows the database by (its SQLHOSTS file). Not a JDBC URL. |
| User / Password | `SYSADM` / empty | Stored in Studio's keystore. A user is an *ident*; its default schema has its name. |
| Schema | empty | Optional. Set with `SET SCHEMA` at the start of each run, so unqualified names find it first (needs Mimer JDBC driver 11.0.4 or later). **List schemas** fills a picker from the database (Mimer's own schemas left out). |
| Advanced: JDBC driver jar | empty | **Needed** unless Mimer SQL is installed on this computer: the `mimjdbc-11.0.4.jar` you downloaded, or a folder holding a `mimjdbc*.jar`. Advanced settings start open while it is empty. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. Sent with each statement (`Statement.setQueryTimeout`): a statement that runs longer ends with `HYT00` "Timeout occurred while waiting for server response". |

## Writing queries

Queries are **Mimer SQL**, sent as typed:

```sql
SELECT carrier, flight_no, origin, dest, departs, delay_minutes FROM demo.flights ORDER BY departs;
SELECT carrier, COUNT(*) AS flights, AVG(delay_minutes) AS avg_delay FROM demo.flights GROUP BY carrier ORDER BY avg_delay DESC;
SELECT * FROM demo.flights ORDER BY departs OFFSET 2 ROWS FETCH FIRST 3 ROWS ONLY;
SELECT CURRENT_USER, CURRENT_DATE, LOCALTIMESTAMP FROM SYSTEM.ONEROW;
SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema = 'demo';
```

- **No `LIMIT` and no `TOP`**: use `FETCH FIRST n ROWS ONLY` and `OFFSET n ROWS`. A `LIMIT` or `TOP` gets Mimer's syntax error plus that hint.
- Names keep the case they were written in and are compared without case, quoted or not (`demo.flights`, `DEMO.FLIGHTS` and `"DEMO"."FLIGHTS"` are the same table). `SELECT ... FROM SYSTEM.ONEROW` (or `VALUES (...)`) for a query without a table. `WITH`, window functions, `BOOLEAN`, intervals, sequences and `BUILTIN.UUID` work; there are no identity columns.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or a comment does not split); the last result is shown. A trailing `;` is fine. A `CREATE PROCEDURE`, `FUNCTION` or `TRIGGER` with `BEGIN ... END` keeps its inner semicolons (`IF ... END IF`, `LOOP ... END LOOP`, `CASE ... END CASE` and `CASE ... END` are followed), so a procedure and its `CALL` can be one run.
- Notebooks: Studio's row-cap wrapper is turned into `FETCH FIRST n ROWS ONLY` on the query itself (or on the wrapper when the query has its own `OFFSET` or `FETCH`).

## Results

- Columns are the query's labels in order, with their JDBC type codes. An unnamed expression (Mimer gives it an empty name) is called `column<n>`.
- `SMALLINT`, `INTEGER`, `REAL`, `DOUBLE PRECISION` as numbers; `BIGINT` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL`/`NUMERIC`/`FLOAT(p)` as exact text (`12.50`); `BOOLEAN` as true or false.
- `DATE`, `TIME`, `TIMESTAMP` and intervals as the text Mimer gives (`2026-01-02`, `2026-03-04 05:06:07.891`, `1 02:03:04.000000`), never shifted into another time zone.
- `BINARY`, `VARBINARY`, `BLOB` and `BUILTIN.UUID` as `\x` hex (the first 4,096 bytes; `uuid.AS_TEXT()` gives the usual form); `CLOB` and `NCLOB` as text (the first million characters); national characters as they are.
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Mimer's JDBC driver sends `Statement.cancel()` to the server, which ends the statement (`-16229` "Cancel requested"). So Stop:

1. tells the helper to cancel; it calls `Statement.cancel()`, answers **"Query cancelled"** at once and ends, which closes the connection (the helper is killed if it has not ended five seconds later);
2. the server ends the statement and the session, which frees its place: with the free licence's two users that matters. Live: Stop answered within 2.5 s of the start of a count that runs for minutes, and two queries right after it worked.

A **query timeout** (advanced settings) ends long statements by itself. Live: a 2-second timeout ended the same count after about 2 s with `HYT00`, and the next query worked.

## Data tree

- Every schema except Mimer's own (`SYSTEM`, `INFORMATION_SCHEMA`, `MIMER`, `ODBC`, `BUILTIN`); its tables, views and synonyms, from JDBC metadata (Mimer answers it from its catalog views).
- Columns with their types (`CHARACTER VARYING(40)`, `DECIMAL(10,2)`, `NATIONAL CHARACTER VARYING(20)`, `BINARY VARYING(4)`, `CLOB(1000)`, `TIMESTAMP(3)`, `BUILTIN.UUID`) and nullability; primary keys and foreign keys.
- The Data tree menu's SQL uses double quotes and `FETCH FIRST n ROWS ONLY`, which Mimer understands.

## dbt

There is no dbt adapter for Mimer SQL: nothing named `dbt-mimer` or `dbt-mimersql` is on PyPI (Mimer publishes `mimerpy` and `sqlalchemy-mimer`, which are not dbt adapters). So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for Mimer SQL.

## Public server

No public Mimer SQL server to try without signing up was found. Use the Docker image above, or `scripts/live/compose.yml` (profile `mimersql`), which seeds `demo.flights` and the view `demo.delayed_flights`.

## Tested

- 28 unit tests: 24 for the main half (descriptor, settings, validation, finding the driver jar and Java, the helper protocol with a stand-in `java`: answer, class path with the driver, Stop, crashes, non-JSON and timeouts, the statement splitter with a procedure body, the row cap, results, update counts, error hints, Test Connection, the Data tree, Mimer's type labels, the schema picker; and, when a Java 11+ is present, the real helper with a jar that holds no Mimer driver) and 4 for the UI half (module id, tile and descriptor, the form, saving and defaults).
- Live, against **Mimer SQL Experience 11.0.9G** (`mimersql/mimersql_v11.0:latest`, free licence) with the Mimer JDBC driver **11.0.4** from Maven Central on Java 21: 18 of 18 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree, the schema picker, a `WITH` query, keys, a foreign key, Mimer types and a view in the Data tree, CLOB, BOOLEAN, binary, UUID, national text and timestamp values, several statements with a `;` in a string, a procedure with `BEGIN ... END` created and called in one run, `OFFSET`/`FETCH` under the notebook cap, the `LIMIT` hint, Stop, the query timeout, a wrong password and a missing database, a missing driver jar).
- The helper ran on Java 21; it is built for Java 11. The older driver in the server image (`mimjdbc3.jar` 11.0.3) runs queries too, but does not know `SET SCHEMA`: with it, leave Schema empty (the error says so).

## Logo

`assets/logo.svg` is a plain tile with the letters Mi, drawn for this extension. It is not Mimer's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/mimersql-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- mimersql          # from the repository root: builds dist/rosetta-studio.mimersql-<version>.zip
```

## License

The extension, the helper's source and the helper jar are MIT. The Mimer JDBC driver is Mimer Information Technology AB's, under its own licence, and is not part of the extension.
