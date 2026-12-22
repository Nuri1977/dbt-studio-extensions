# YashanDB for Rosetta Studio

Adds **YashanDB** as a database connection (port 1688 by default).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **YashanDB** | `yashandb` | a small Java helper in the extension with the **bundled YashanDB JDBC driver** (1.10.19, Apache 2.0), run with **your Java 11 or later** | none on PyPI (below) | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs YashanDB's **Oracle-style SQL** in the SQL Editor and Notebooks (with **Stop**), and shows schemas, tables, views, synonyms and columns with keys and identity columns in the Data tree.

## Why a Java helper

YashanDB servers speak YashanDB's own binary protocol, and there is no YashanDB client for Node. YashanDB's JDBC driver is published on Maven Central under the Apache License 2.0, so the extension carries:

- `helper/yashandb-helper.jar`: one small Java class (source in `helper/src/studio/yashandb/YashanHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`);
- `vendor/yashandb-jdbc-1.10.19.jar`: YashanDB's JDBC driver, unchanged from Maven Central (`com.yashandb:yashandb-jdbc`; licence and checksums in `vendor/LICENSES.md`). Nothing needs to be downloaded. **JDBC driver jar** under the form's advanced settings can point to another `yashandb-jdbc-<version>.jar` instead.

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp yashandb-helper.jar:<driver jar> studio.yashandb.YashanHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: an `ALTER SESSION` or a temporary table does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.yashandb-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick YashanDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `1688` | The YashanDB server and its port (`LISTEN_ADDR` in its configuration). |
| User / Password | `SYS` / empty | Stored in Studio's keystore. User names are upper case unless they were created in quotes. A user can be locked after several wrong passwords. |
| Schema | empty | Optional: the schema that unqualified names mean (`ALTER SESSION SET CURRENT_SCHEMA`), such as `STUDIO_DEMO`. In YashanDB a schema is a user. Empty: the user's own schema. Another user's schema needs the `ALTER SESSION` privilege. **List schemas** fills a picker from the server (YashanDB's own schemas `SYS`, `MDSYS`, `AUDITOR`, `SECURITOR`, `XA_SYS` and `PUBLIC` left out). |
| Show only this schema in the Data tree | off | With a schema set: the Data tree shows only that schema. Off: every schema you can see but YashanDB's own. |
| Advanced: JDBC driver jar | empty | Optional. Empty: the bundled driver 1.10.19. Or the full path of another `yashandb-jdbc-<version>.jar` (from https://repo1.maven.org/maven2/com/yashandb/yashandb-jdbc/ or the `drivers` folder of a YashanDB installation). |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. A statement that runs longer is ended the way Stop ends it (below), with "Query timeout: ...". |
| Advanced: Connection properties | empty | Optional `KEY=VALUE` pairs separated by `;`, given to the YashanDB JDBC driver as properties: for example `socketTimeout=0`. |

One YashanDB instance is one database, so there is no database field. There is no TLS option in the form: a server with SSL needs the driver's SSL settings as connection properties and its certificate files. Sign-ins with a hardware key or SM-series ciphers need the driver's native libraries, which the extension does not carry; user and password sign-ins need nothing else.

## Writing queries

Queries are YashanDB SQL (close to Oracle SQL), sent as typed:

```sql
SELECT * FROM STUDIO_DEMO.CUSTOMERS ORDER BY ID;
SELECT CITY, COUNT(*) AS CUSTOMERS, SUM(BALANCE) AS BALANCE FROM STUDIO_DEMO.CUSTOMERS GROUP BY CITY ORDER BY BALANCE DESC;
SELECT * FROM STUDIO_DEMO.CUSTOMER_TOTALS ORDER BY TOTAL DESC;
SELECT NAME FROM STUDIO_DEMO.CUSTOMERS ORDER BY BALANCE DESC LIMIT 3;
SELECT NAME FROM STUDIO_DEMO.CUSTOMERS ORDER BY ID OFFSET 1 ROWS FETCH NEXT 2 ROWS ONLY;
SELECT SYSDATE, USER, (SELECT BANNER FROM V$VERSION WHERE ROWNUM = 1) FROM DUAL;
```

- Unquoted names are stored in **upper case** (`customers` is `CUSTOMERS`); a `"quoted"` name keeps its case exactly, so `"customers"` is another name. A "table or view does not exist" (YAS-02012), "user does not exist" (YAS-02010) or "invalid identifier" (YAS-04243) for a lower-case quoted name gets that hint.
- **Row limits**: a trailing `LIMIT n`, `LIMIT offset, n` or `LIMIT n OFFSET m`, `ROWNUM <= n`, and `OFFSET m ROWS FETCH NEXT n ROWS ONLY` (no `TOP`).
- Tables are `SCHEMA.TABLE`; unqualified names are the connection's schema (or the user's own).
- Comments: `-- ...` and `/* ... */`.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or a comment does not split); the last result is shown. A line holding only `/` also ends a statement, as in YashanDB's own `yasql`.
- **PL/SQL blocks** (`BEGIN ... END;`, `DECLARE ...`, `CREATE [OR REPLACE] PROCEDURE / FUNCTION / TRIGGER / PACKAGE / TYPE`) are sent whole, up to a line holding only `/` or the end of the run. Put a `/` line after a block when more statements follow it.
- Notebooks: Studio's row-cap wrapper is taken off and the cap is given to the driver as its row limit (`setMaxRows`), so the query runs as typed (a `WITH`, a `CALL` or a block included) and keeps its `ORDER BY`.

## Results

- Columns are the query's labels in order (upper case unless quoted), with their JDBC type codes.
- `TINYINT`, `SMALLINT`, `INT`, `FLOAT`, `DOUBLE` as numbers; `BIGINT` (and `COUNT(*)`) as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `NUMBER`/`DECIMAL` as exact text, a whole-number one as a number when it fits. YashanDB keeps `NUMBER` values without trailing zeros, so `12.50` in a `NUMBER(10,2)` comes back as `12.5`. `BOOLEAN` and `BIT(1)` as true or false.
- `DATE` (Oracle-style, with a time of day) as `2026-01-02 00:00:00`, `TIMESTAMP` as `2026-01-02 03:04:05` (with a fraction only when there is one: `10:00:00.25`), never shifted into another time zone; other date and time types as YashanDB's text.
- `CHAR` with its trailing blanks, as stored; `VARCHAR`, `VARCHAR2`, `NCHAR` and `CLOB` as text (the first million characters); `BLOB`, `RAW` and other binary types as `\x` hex (the first 4,096 bytes).
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Stop:

1. tells the helper to cancel; it sends `Statement.cancel()` to the server, answers **"Query cancelled"** at once and ends, which also closes its connection (the helper is killed if it has not ended five seconds later);
2. YashanDB ends the statement at once ("YAS-02094 current session has been killed or canceled"), rolling back the session's uncommitted work. Live (YashanDB 23.4.7.100, driver 1.10.19): Stop answered in a few milliseconds, and `V$SESSION` showed the statement gone within a quarter of a second.

The **query timeout** works the same way: after the given seconds the helper answers "Query timeout: the statement ran longer than n s, so it was cancelled on the server and the connection was closed" and ends.

## Data tree

- Every schema you can see but YashanDB's own (or only the connection's schema, with **Show only this schema in the Data tree**), from the Oracle-style dictionary views: tables, views (and materialized views) and synonyms from `ALL_OBJECTS`, columns from `ALL_TAB_COLUMNS`. The public synonyms (`PUBLIC`, over 800 of them for the dictionary views) are left out.
- Columns with their types (`VARCHAR(40)`, `NUMBER(10,2)`, `TIMESTAMP(6)`, `CLOB`, `BOOLEAN`), nullability, primary keys and foreign keys (`ALL_CONSTRAINTS`, `ALL_CONS_COLUMNS`), and identity columns (`GENERATED ... AS IDENTITY`, from `ALL_TAB_COLUMNS.IDENTITY_COLUMN`) as auto-increment.
- The Data tree menu's SQL uses upper-case names, double quotes only where needed and a trailing `LIMIT n`.

## dbt

There is no dbt adapter for YashanDB on PyPI (checked 2026-12-17: no `dbt-yashandb` or any other dbt package for it). So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for YashanDB.

## Public server

There is no public YashanDB server to try without signing up. Use the Docker setup in `scripts/live/compose.yml` (profile `yashandb`): YashanDB's own single-node image `yasdb/yashandb:23.4.7.100`. It takes about a minute to set itself up on first start.

## Tested

- 31 unit tests: 26 for the main half (descriptor, settings, validation, the bundled driver and its licence, the driver jar setting, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop answered by the helper and by killing it, crashes, non-JSON and timeouts, the statement splitter with `/` lines and PL/SQL blocks, the row cap, results, update counts, error hints, Test Connection, the Data tree, type labels, the schema picker; and, when a Java 11+ is present, the real helper without a driver and with the bundled driver) and 5 for the form.
- Live, against **YashanDB 23.4.7.100** (Docker, `yasdb/yashandb`) with the bundled driver **1.10.19** on Java 21: 16 of 16 checks pass each time (check data, Test Connection, typed rows with an exact 64-bit id and a timestamp fraction, a notebook cell, an error, the Data tree, the schema picker, `V$VERSION`, keys, a foreign key, an identity column, a view and a synonym in the Data tree and "only this schema", `CLOB`, `BOOLEAN`, `BLOB` and `COUNT(*)` values, several statements with a PL/SQL block and a `/` line, double-quoted names, `LIMIT m, n`, `ROWNUM`, `FETCH NEXT` and a capped notebook cell, the quoted-name hints, Stop with the statement gone on the server, the query timeout, a wrong login, a missing schema and a missing driver jar).

## Logo

`assets/logo.svg` is a plain tile with the letters YS, drawn for this extension. It is not YashanDB's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/yashandb-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- yashandb          # from the repository root: builds dist/rosetta-studio.yashandb-<version>.zip
YASHANDB_HOST=127.0.0.1 YASHANDB_PORT=21688 YASHANDB_PASSWORD=... node scripts/test-live.mjs yashandb   # from the repository root: live tests
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0. The bundled YashanDB JDBC driver is YashanDB's, under the Apache License 2.0 (`vendor/LICENSES.md`).
