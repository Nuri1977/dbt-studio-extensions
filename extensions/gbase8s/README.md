# GBase 8s for Rosetta Studio

Adds **GBase 8s** as a database connection, through the server's **SQLI listener** (`onsoctcp` in `sqlhosts`, port 9088 by default).

GBase 8s is a database made by General Data Technology (GBASE) that grew out of **IBM Informix**: it is an Informix fork, with Informix's protocol (SQLI), catalog (`systables`, `syscolumns`, `sysmaster`) and SQL, renamed (`gbasedbt` for `informix`, `GBASEDBTSERVER` for `INFORMIXSERVER`) and extended with Oracle and MySQL SQL modes. This extension is built like the IBM Informix extension of this repository, but for GBase 8s's own JDBC driver, defaults and catalog. The Informix extension does not reach GBase 8s 8.8 (see "The Informix driver" below).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **GBase 8s** | `gbase8s` | a small Java helper in the extension with the **GBase 8s JDBC driver you download** (`com.gbasedbt:jdbc`), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **GBase 8s SQL** in the SQL Editor and Notebooks (with **Stop**), and shows the database's owners, tables, views, synonyms and columns with keys in the Data tree.

## Why a Java helper, and why you download the driver

GBase 8s speaks SQLI, a binary protocol that only the vendors' own clients speak, and there is no pure-JavaScript client for Node. So the extension carries:

- `helper/gbase8s-helper.jar`: one small Java class (source in `helper/src/studio/gbase8s/GBase8sHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`).

It does **not** carry the GBase 8s JDBC driver: the driver is published under the "GBase LICENSE AGREEMENT", which does not clearly allow passing it on inside another product (see `vendor/LICENSES.md`). You download it once:

1. Open https://repo1.maven.org/maven2/com/gbasedbt/jdbc/ and pick a version folder (tested with **3.6.5.218_nobson**; the `_nobson` builds leave out the BSON classes, which are only needed for BSON and JSON columns).
2. Download `jdbc-<version>.jar` from it (for example `jdbc-3.6.5.218_nobson.jar`) and keep it somewhere it will stay.
3. In the connection form, open **Advanced settings** and set **JDBC driver jar** to the full path of that file.

For each request (Test Connection, a query, the Data tree, the database list) Studio starts `java -cp gbase8s-helper.jar:<your jdbc jar> studio.gbase8s.GBase8sHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET ...` or a temporary table does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found.

## The Informix driver

IBM's Informix JDBC driver (used by the Informix extension) was tried against GBase 8s 8.8 and does not work: driver 15.0.1.4 stops at sign-in ("Invalid message type received from the sqlexec process", error -408), and driver 4.50.12 signs in but fails at once on `informix.systables` (error -206), because GBase 8s's catalog owner is `gbasedbt`. So use this extension, with the GBase 8s driver, for GBase 8s.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.gbase8s-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above), and download the JDBC driver jar (above).
3. **Connections → Add**, pick GBase 8s, fill in the form (with **JDBC driver jar**) and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `9088` | The server's **SQLI** listener (`onsoctcp`). |
| Server name | empty | Optional: the listener's `GBASEDBTSERVER` name (its `DBSERVERNAME` or an alias, such as `gbase01`). Empty works; if set, it must match. |
| User / Password | `gbasedbt` / empty | Stored in Studio's keystore. GBase 8s signs in operating system users of the server (such as `gbasedbt`) or its internal users. |
| Database | `demo` | The database to open. **List databases** fills a picker from the server (`sysmaster:sysdatabases`, the server's own databases such as `sysmaster` and `sys` left out). |
| SQL mode | GBase | The session's `SQLMODE`: **GBase** for the server's own, Informix-style SQL, or **Oracle compatible** / **MySQL compatible**. The extension always sends one: without it, the driver's own default refused `DATETIME YEAR TO SECOND` and `database:table` names in tests. |
| Double quotes name tables and columns | On | Sends `DELIMIDENT=y`, so `"name"` is a name, as in standard SQL, and the SQL that Studio writes for the Data tree menu works. Strings take single quotes. |
| Advanced: JDBC driver jar | empty | **Required.** The full path of the `jdbc-<version>.jar` you downloaded (above). The advanced settings start open until it is set. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. A statement that runs longer is ended the way Stop ends it (below), with "Query timeout: ...". |
| Advanced: Connection properties | empty | Optional `KEY=VALUE` pairs separated by `;`, added to the JDBC URL: for example `DB_LOCALE=zh_CN.utf8;CLIENT_LOCALE=zh_CN.utf8` (which also makes the server's messages Chinese), or `IFX_LOCK_MODE_WAIT=10`. `SQLMODE` and `DELIMIDENT` come from their own fields. Non-ASCII text (`Zürich 天津`) worked without any locale setting in tests. |

There is no TLS option in the form. A server with an SSL listener needs the driver's SSL settings and a Java trust store, which can be given as connection properties and Java options outside Studio.

## Writing queries

In the GBase SQL mode, queries are **GBase 8s (Informix-style) SQL**, sent as typed:

```sql
SELECT id, name, city, signup_date, balance FROM customers ORDER BY id;
SELECT * FROM customer_totals ORDER BY total DESC;
SELECT FIRST 3 * FROM orders ORDER BY amount DESC;
SELECT TOP 3 * FROM orders ORDER BY amount DESC;
SELECT name FROM customers ORDER BY name LIMIT 2;
SELECT SKIP 1 FIRST 2 name FROM customers ORDER BY id;
SELECT TODAY, CURRENT YEAR TO SECOND, DBINFO('version', 'full') FROM dual;
```

- **Row limits**: `SELECT FIRST n ...`, `SELECT SKIP m FIRST n ...`, `SELECT TOP n ...` and a trailing `LIMIT n`.
- Names are kept in lower case. Tables are `owner.table` (the owner is the Data tree's schema); a table in another database on the same server is `database:owner.table`. `dual` is a one-row table.
- Comments: `-- ...`, `/* ... */` and `{ ... }`.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or any of the three comments does not split); the last result is shown.
- In the Oracle or MySQL mode the server takes that dialect's syntax instead (for example `ROWNUM` and `VARCHAR2` in the Oracle mode); a syntax error there says that the GBase mode takes Informix-style SQL.
- Notebooks: Studio's row-cap wrapper is taken off and the cap is given to the driver as its row limit (`setMaxRows`), so the query runs as typed in every mode, `WITH` and `EXECUTE FUNCTION` included.

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `SMALLINT`, `INTEGER`, `SERIAL`, `FLOAT`, `SMALLFLOAT` as numbers; `INT8`, `BIGINT`, `SERIAL8`, `BIGSERIAL` (and `COUNT(*)`, which is `INT8` here) as numbers when they fit JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL(p,s)` and `MONEY` as exact text (`12.50`); `BOOLEAN` as true or false.
- `DATE`, `DATETIME` and `INTERVAL` as the text the server gives (`2026-01-02`, `2026-01-02 03:04:05`, `1 02:03:04`), never shifted into another time zone.
- `CHAR` and `NCHAR` with their trailing blanks, as stored; `VARCHAR`, `LVARCHAR` and `TEXT` as text; `CLOB` as text (the first million characters); `BYTE` and `BLOB` as `\x` hex (the first 4,096 bytes). `CLOB` and `BLOB` were checked live (the test image has a smart large object space).
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Stop tells the helper to cancel; it sends the driver's `Statement.cancel()`, answers **"Query cancelled"** at once and ends, which closes its connection (the helper is killed if it has not ended five seconds later). The server ends a session whose client has gone, together with its running statement, and rolls back its uncommitted work. Live: Stop answered in under 1.5 s, and `sysmaster:syssqlcurses` showed the statement gone 1.5 s later.

The **query timeout** works the same way: after the given seconds the helper answers "Query timeout: the statement ran longer than n s, so the connection was closed and the server ended it" and ends.

## Data tree

- The connection's database: its tables, views, synonyms and external tables from `systables`, grouped by **owner** (shown as the schema). The system catalog is left out: on GBase 8s 8.8 that is everything below the catalog's ` VERSION` row (table id 999), which takes in GBase 8s's own catalog views (`user_objects`, `dba_tables`, `dual`, `recyclebin`, `v$version` and so on, ids 570 to 614); user tables start at id 1000. On a server without that row, ids below 100 are the catalog, as on Informix.
- Columns with their types (`VARCHAR(40)`, `DECIMAL(10,2)`, `MONEY(8,2)`, `DATETIME YEAR TO SECOND`, `LVARCHAR(200)`; the driver names an `INTERVAL` column without its qualifier), nullability, and `SERIAL`/`SERIAL8`/`BIGSERIAL` columns as auto-increment; primary keys and foreign keys, from JDBC metadata.

## dbt

There is no dbt adapter for GBase 8s: nothing named `dbt-gbase8s`, `dbt-gbase` or `dbt-gbasedbt` is on PyPI (checked December 2026). So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for GBase 8s.

## Public server

There is no public GBase 8s server to try without signing up. Use the Docker setup in `scripts/live/compose.yml` (profile `gbase8s`): a community GBase 8s 8.8 image (`liaosnet/gbase8s`, server name `gbase01`, user `gbasedbt`).

## Tested

- 25 unit tests for the main half (descriptor, settings and the SQL mode, validation, the driver jar setting, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop answered by the helper and by killing it, crashes, non-JSON and timeouts, the statement splitter with three kinds of comments, the row cap, results, update counts, error hints, Test Connection, the Data tree, type labels, the database picker; and, when a Java 11+ is present, the real helper without a driver, and with one when `GBASE8S_DRIVER_JAR` is set) and 5 for the form.
- Live, against **GBase 8s Server 8.8** (`GBase Server Version 12.10.FC4G1`, Docker image `liaosnet/gbase8s:v8.8_3652L11_csdk_x64`) with driver **3.6.5.218_nobson** on Java 21: 17 of 17 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree, the database picker, `DBINFO`, keys, a foreign key, a serial column, a view and a synonym in the Data tree and no catalog views, `INTERVAL`, `LVARCHAR`, `BOOLEAN`, `MONEY` and `COUNT(*)` values, several statements with `{ }` comments and a `;` in a string, double-quoted names and a capped notebook cell, `FIRST`, `TOP` and `LIMIT` in the GBase mode with the hint in the MySQL mode and `ROWNUM` in the Oracle mode, non-ASCII text, Stop with the statement gone on the server, the query timeout, a wrong password, a missing database, a wrong server name and a missing driver jar).

## Logo

`assets/logo.svg` is a plain red tile with a database outline and the characters 8s, drawn for this extension. It is not GBASE's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/gbase8s-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
GBASE8S_DRIVER_JAR=/path/to/jdbc-3.6.5.218_nobson.jar npm test   # also runs the real helper with the real driver
npm run pack -- gbase8s           # from the repository root: builds dist/rosetta-studio.gbase8s-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0. The GBase 8s JDBC driver is GBASE's, under its own licence, and is not part of the extension (`vendor/LICENSES.md`).
