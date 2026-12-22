# IBM Informix for Rosetta Studio

Adds **IBM Informix** (Informix Dynamic Server) as a database connection, through the server's **SQLI listener** (`onsoctcp` in `sqlhosts`, port 9088 by default).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **IBM Informix** | `informix` | a small Java helper in the extension with the **IBM Informix JDBC driver you download** (`com.ibm.informix:jdbc`), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **Informix SQL** (the database's own SQL dialect) in the SQL Editor and Notebooks (with **Stop**), and shows the database's owners, tables, views, synonyms and columns with keys in the Data tree.

## Why a Java helper, and why you download the driver

Informix servers speak SQLI, a binary protocol that only IBM's own clients speak. There is no pure-JavaScript client for Node (the Node packages for Informix all build native code against IBM's client SDK). So the extension carries:

- `helper/informix-helper.jar`: one small Java class (source in `helper/src/studio/informix/InformixHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`).

It does **not** carry IBM's JDBC driver: the driver is published under the "IBM Informix JDBC Software License Agreement", which does not clearly allow passing it on inside another product (see `vendor/LICENSES.md`). You download it once:

1. Open https://repo1.maven.org/maven2/com/ibm/informix/jdbc/ and pick a version folder (tested with **15.0.1.4**; 4.50.x works too).
2. Download `jdbc-<version>.jar` from it (for example `jdbc-15.0.1.4.jar`) and keep it somewhere it will stay.
3. In the connection form, open **Advanced settings** and set **JDBC driver jar** to the full path of that file.

The driver's `bson` dependency is not needed: it is only used for Informix's BSON and JSON column types.

For each request (Test Connection, a query, the Data tree, the database list) Studio starts `java -cp informix-helper.jar:<your jdbc jar> studio.informix.InformixHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET ...` or a temporary table does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.informix-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above), and download the JDBC driver jar (above).
3. **Connections → Add**, pick IBM Informix, fill in the form (with **JDBC driver jar**) and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `9088` | The server's **SQLI** listener (`onsoctcp`). The DRDA listener (9089) needs another driver and does not work here. |
| Server name | empty | Optional: the listener's `INFORMIXSERVER` name (its `DBSERVERNAME` or an alias, such as `informix` or `ol_informix1410`). Empty works with current drivers; if set, it must match. |
| User / Password | `informix` / empty | Stored in Studio's keystore. Informix signs in operating system users of the server (or its internal users). |
| Database | `demo` | The database to open. **List databases** fills a picker from the server (`sysmaster:sysdatabases`, the server's own databases left out). |
| Double quotes name tables and columns | On | Sends `DELIMIDENT=y`, so `"name"` is a name, as in standard SQL, and the SQL that Studio writes for the Data tree menu works. Strings take single quotes. Switch it off to have `"text"` be a string, the Informix default. |
| Advanced: JDBC driver jar | empty | **Required.** The full path of the `jdbc-<version>.jar` you downloaded (above). The advanced settings start open until it is set. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. A statement that runs longer is ended the way Stop ends it (below), with "Query timeout: ...". |
| Advanced: Connection properties | empty | Optional `KEY=VALUE` pairs separated by `;`, added to the JDBC URL: for example `DB_LOCALE=en_US.utf8;CLIENT_LOCALE=en_US.utf8` for a UTF-8 database, or `IFX_LOCK_MODE_WAIT=10`. |

There is no TLS option in the form. A server with an SSL listener needs the driver's SSL settings and a Java trust store, which can be given as connection properties and Java options outside Studio.

## Writing queries

Queries are **Informix SQL**, sent as typed:

```sql
SELECT carrier, flight_no, origin, dest, departs, delay_minutes FROM flights ORDER BY departs;
SELECT carrier, COUNT(*) AS flights, AVG(delay_minutes) AS avg_delay FROM flights GROUP BY carrier ORDER BY avg_delay DESC;
SELECT FIRST 3 * FROM flights ORDER BY fare DESC;
SELECT SKIP 2 FIRST 3 carrier, flight_no FROM flights ORDER BY departs;
SELECT TODAY, CURRENT YEAR TO SECOND, DBINFO('version', 'full') FROM systables WHERE tabid = 1;
SELECT tabname, tabtype FROM systables WHERE tabid >= 100;
```

- **Row limits**: `SELECT FIRST n ...` and `SELECT SKIP m FIRST n ...`; Informix 12.10 and later also take a trailing `LIMIT n`. There is **no `TOP`**: a `TOP` gets Informix's syntax error (-201) plus that hint.
- Names are kept in lower case. Tables are `owner.table` (the owner is the Data tree's schema); a table in another database on the same server is `database:owner.table`.
- Comments: `-- ...`, `/* ... */` and `{ ... }`.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or any of the three comments does not split); the last result is shown. A trailing `;` is fine.
- Notebooks: Studio's row-cap wrapper is taken off and the cap is given to the driver as its row limit (`setMaxRows`), so the query runs as typed on every Informix version, `WITH` and `EXECUTE FUNCTION` included.

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `SMALLINT`, `INTEGER`, `SERIAL`, `FLOAT`, `SMALLFLOAT` as numbers; `INT8`, `BIGINT`, `SERIAL8`, `BIGSERIAL` as numbers when they fit JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL(p,s)` and `MONEY` as exact text (`12.50`); a whole-number `DECIMAL` such as `COUNT(*)` (which is `DECIMAL` in Informix) as a number when it fits; `BOOLEAN` as true or false.
- `DATE`, `DATETIME` and `INTERVAL` as the text Informix gives (`2026-01-02`, `2026-01-02 03:04:05`, `1 02:03:04`), never shifted into another time zone.
- `CHAR` and `NCHAR` with their trailing blanks, as stored; `VARCHAR`, `LVARCHAR` and `TEXT` as text; `CLOB` as text (the first million characters); `BYTE` and `BLOB` as `\x` hex (the first 4,096 bytes). `TEXT` and `BYTE` were checked live; `CLOB` and `BLOB` need a smart large object space (sbspace), which the test image does not have, so they were not.
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

The Informix driver accepts `Statement.cancel()`, but the server goes on with the statement (tested with Informix 14.10 and driver 15.0.1.4: a 12-second count ran to its end after a cancel). So Stop:

1. tells the helper to cancel; it still sends `Statement.cancel()`, answers **"Query cancelled"** at once and ends, which closes its connection (the helper is killed if it has not ended five seconds later);
2. the server ends a session whose client has gone at once, together with its running statement, and rolls back its uncommitted work. Live: Stop answered in a few milliseconds, and `sysmaster:syssqlcurses` showed the statement gone within a second.

The **query timeout** works the same way: after the given seconds the helper answers "Query timeout: the statement ran longer than n s, so the connection was closed and the server ended it" and ends. Live: a 2-second timeout ended a long count after 2.2 s, and the server ended the statement.

## Data tree

- The connection's database: its tables, views, synonyms and external tables from `systables` with `tabid >= 100` (so not the system catalog), grouped by **owner** (shown as the schema).
- Columns with their types (`varchar(40)`, `decimal(10,2)`, `money(8,2)`, `datetime year to second`, `interval day to second`, `lvarchar(200)`), nullability, and `SERIAL`/`SERIAL8`/`BIGSERIAL` columns as auto-increment; primary keys and foreign keys, from JDBC metadata.
- The Data tree menu's SQL uses lower-case names, double quotes only where needed (with `DELIMIDENT` on) and a trailing `LIMIT n` (Informix 12.10 and later).

## dbt

There is no dbt adapter for Informix: nothing named `dbt-informix` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for Informix.

## Public server

There is no public Informix server to try without signing up. Use the Docker setup in `scripts/live/compose.yml` (profile `informix`): IBM's Informix Developer Edition image (`ibmcom/informix-developer-database`, free for development; you accept its licence by setting `LICENSE=accept`).

## Tested

- 25 unit tests for the main half (descriptor, settings, validation, the driver jar setting, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop answered by the helper and by killing it, crashes, non-JSON and timeouts, the statement splitter with Informix's three kinds of comments, the row cap, results, update counts, error hints, Test Connection, the Data tree, type labels, the database picker; and, when a Java 11+ is present, the real helper without a driver, and with one when `INFORMIX_DRIVER_JAR` is set) and 5 for the form.
- Live, against **IBM Informix Dynamic Server 14.10.FC7W1DE** (Developer Edition, Docker) with driver **15.0.1.4** on Java 21: 16 of 16 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree, the database picker, `DBINFO`, keys, a foreign key, a serial column, a view and a synonym in the Data tree, `INTERVAL`, `LVARCHAR`, `BOOLEAN`, `MONEY` and `COUNT(*)` values, several statements with `{ }` comments and a `;` in a string, double-quoted names and a capped notebook cell, the `TOP` hint, Stop with the statement gone on the server, the query timeout, a wrong password, a missing database and a missing driver jar).

## Logo

`assets/logo.svg` is a plain tile with the letters Ix, drawn for this extension. It is not IBM's or Informix's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/informix-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
INFORMIX_DRIVER_JAR=/path/to/jdbc-15.0.1.4.jar npm test   # also runs the real helper with the real driver
npm run pack -- informix          # from the repository root: builds dist/rosetta-studio.informix-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0. The IBM Informix JDBC driver is IBM's, under its own licence, and is not part of the extension (`vendor/LICENSES.md`).
