# OpenLink Virtuoso for Rosetta Studio

Adds **OpenLink Virtuoso** (the SQL and SPARQL database; tested with Virtuoso Open Source 7.2) as a database connection, through the server's **SQL port** (`ServerPort` in `virtuoso.ini`, 1111 by default).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **OpenLink Virtuoso** | `virtuoso` | a small Java helper in the extension with **OpenLink's Virtuoso JDBC driver** (bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **Virtuoso SQL** and **SPARQL** (a statement that starts with the keyword `SPARQL`) in the SQL Editor and Notebooks (with **Stop**), and shows catalogs, owners, tables, views and columns with keys in the Data tree.

## Why a Java helper

Virtuoso's SQL port speaks OpenLink's own protocol, which only OpenLink's clients (ODBC, JDBC, ADO.NET) speak; there is no JavaScript client for Node. So the extension carries:

- `helper/virtuoso-helper.jar`: one small Java class (source in `helper/src/studio/virtuoso/VirtuosoHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`);
- `vendor/virtjdbc4_3-3.123.jar`: OpenLink's Virtuoso JDBC driver, build 3.123, unchanged from Maven Central (`com.openlinksw:virtjdbc4_3`).

The driver is part of Virtuoso Open Source, which is GPL-2.0 with OpenLink's **Client Protocol Driver exemption**: the unmodified client libraries, JDBC included, may be used in any application without the GPL applying to it. The jar is bundled unmodified, with the GPL text and where its source is, in `vendor/` (see `vendor/LICENSES.md`). To use another copy of the driver, set **JDBC driver jar** under Advanced settings.

For each request (Test Connection, a query, the Data tree, the catalog list) Studio starts `java -cp virtuoso-helper.jar:virtjdbc4_3-3.123.jar studio.virtuoso.VirtuosoHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET ...` or a temporary table does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.virtuoso-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick OpenLink Virtuoso, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `1111` | The server's **SQL port**. The HTTP port (8890, the SPARQL endpoint and Conductor) does not answer this protocol: Test Connection then says so after 20 seconds. |
| User / Password | `dba` / empty | Stored in Studio's keystore. Virtuoso signs in its own SQL users (`dba` is the administrator). SPARQL needs the user to have the `SPARQL_SELECT` role (and `SPARQL_UPDATE` to change data). |
| Catalog | `DB` | The current catalog (Virtuoso's "qualifier", like `USE`): one- and two-part names are looked up in it. **List catalogs** fills a picker from the server. |
| Show system tables in the Data tree | Off | Shows `SYS_*`, `RDF_QUAD` and the other system tables. |
| Advanced: Catalogs in the Data tree | empty | Empty: the connection's catalog, with owners as schemas. A list such as `DB, Demo`, or `*` for all: schemas then read `catalog.owner` (`Demo.demo`). |
| Advanced: JDBC driver jar | empty | Empty: the bundled driver. Or the full path of another `virtjdbc4_3.jar` / `virtjdbc4_2.jar`. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. A statement that runs longer is cancelled on the server and ended the way Stop ends it (below), with "Query timeout: ...". |
| Advanced: URL attributes | empty | Optional `KEY` or `KEY=VALUE` separated by `;`, added to the JDBC URL (`jdbc:virtuoso://host:port/KEY=VALUE`): for example `SSL` for a TLS port, or `log_enable=2`. The user and password always come from their fields. |

TLS (the driver's `SSL` attribute, with a Java trust store) was not tested: the test image has no TLS SQL port.

## Writing queries

Queries are **Virtuoso SQL**, sent as typed:

```sql
SELECT * FROM demo.customers ORDER BY id;
SELECT TOP 5 * FROM demo.orders ORDER BY amount DESC;
SELECT TOP 2, 5 id, status FROM demo.orders ORDER BY id;          -- skip 2, then 5 rows
SELECT name, total FROM demo.customer_totals ORDER BY total DESC;
SELECT TOP 10 KEY_TABLE FROM DB.DBA.SYS_KEYS;                     -- catalog.owner.table
SELECT now(), sys_stat('st_dbms_ver');
```

- **Row limits**: `SELECT TOP n ...` and `SELECT TOP skip, n ...`. Virtuoso SQL has **no `LIMIT`**: a `LIMIT` gets the syntax error plus that hint (`LIMIT` belongs to SPARQL).
- Names are `catalog.owner.table`; one- and two-part names are looked up in the connection's catalog. Names are not case-sensitive (the default `CaseMode` 2). `"..."` quotes a name, `'...'` is a string (`''` and `\'` inside), `N'...'` a Unicode string.
- `VARCHAR` is 8-bit: text beyond Latin-1 belongs in `NVARCHAR` columns, written as `N'...'`.
- Several statements separated by `;` run in order on one connection; a `;` inside a string, a quoted name, a comment (`--`, `/* */`) or a `{ }` block (a procedure body, a SPARQL graph pattern) does not split. The last result is shown. A trailing `;` is fine.
- Notebooks: Studio's row-cap wrapper is taken off and the cap is given to the driver as its row limit (`setMaxRows`), so the query runs as typed, SPARQL included.

### SPARQL

Virtuoso runs SPARQL through SQL: a statement that **starts with the keyword `SPARQL`** is a SPARQL query, and its variables are the result's columns.

```sql
SPARQL SELECT DISTINCT ?g WHERE { GRAPH ?g { ?s ?p ?o } };

SPARQL
PREFIX foaf: <http://xmlns.com/foaf/0.1/>
SELECT ?person ?name FROM <urn:studio:demo>
WHERE { ?person a foaf:Person ; foaf:name ?name }
ORDER BY ?name;

SPARQL INSERT DATA { GRAPH <urn:example> { <urn:a> <urn:name> "Zoë" } };
SPARQL CLEAR GRAPH <urn:example>;
```

- `PREFIX` lines follow the keyword. `LIMIT` and `OFFSET` work here.
- IRIs come back as their text (`http://...`), literals as their text without language tag or datatype; numbers as numbers, dates as text.
- Text beyond ASCII inside SPARQL strings is sent as `\uXXXX` escapes (the driver's own encoding of it is not read by the SPARQL compiler), and RDF text read back is decoded as UTF-8, so `"Zürich"` and `"佐藤健二"@ja` round-trip. IRIs are sent as typed.
- A `SELECT ?s ...` without the keyword gets the syntax error plus a hint to add it.

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `SMALLINT`, `INTEGER`, `REAL`, `DOUBLE PRECISION` as numbers; `BIGINT` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL(p,s)` as exact text with its scale (`12.50`); a computed `DECIMAL` (`SUM`, `AVG` of a view) as the server sends it (`172.4`), and as a number when it is whole.
- `DATE`, `TIME` and `DATETIME`/`TIMESTAMP` as text (`2026-01-02`, `2026-01-02 03:04:05`), the server's own wall-clock time, never shifted into another time zone.
- `VARCHAR`, `NVARCHAR` and `LONG VARCHAR` as text (the first million characters); `VARBINARY` and `LONG VARBINARY` as `\x` hex (the first 4,096 bytes).
- `LONG NVARCHAR` cannot be read by the Virtuoso JDBC driver (build 3.123 reads it wrongly or fails), so such a column shows a note instead: select `CAST(column AS NVARCHAR)` to see its text.
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Stop tells the helper to cancel. It sends `Statement.cancel()`, which Virtuoso acts on (the server aborts the statement: "Transaction aborted due to async rollback"), answers **"Query cancelled"** at once and ends, which closes its connection (the helper is killed if it has not ended five seconds later). Live: Stop answered in a few milliseconds, and `status('c')` no longer listed the statement 1.5 seconds later.

The **query timeout** works the same way: after the given seconds the helper cancels the statement, answers "Query timeout: the statement ran longer than n s, so it was cancelled and the connection closed" and ends. (The driver's own `setQueryTimeout` is only a socket read timeout, so it is not used.) Live: a 2-second timeout ended a long count after about 2 s, and the server ended the statement.

`delay(n)` (Virtuoso's sleep) is not interruptible on the server: Stop still answers at once, but the server finishes the delay.

## Data tree

- The connection's catalog (or the catalogs set under Advanced settings): its tables and views from JDBC metadata, grouped by **owner** (shown as the schema, or as `catalog.owner` when more than one catalog is shown). System tables are left out unless asked for.
- Columns with their types (`NVARCHAR(40)`, `DECIMAL(10,2)`, `DATETIME`), nullability and `IDENTITY` columns as auto-increment (from `DB.DBA.SYS_COLS`, which the driver's metadata does not report correctly); primary keys and foreign keys of tables.
- The Data tree menu's SQL uses double quotes where needed and `SELECT TOP n`; with `catalog.owner` schemas it reads `"Demo.demo".customers`, which Virtuoso takes as the three-part name.
- RDF data is not in the Data tree as tables (it is all in `DB.DBA.RDF_QUAD`); list graphs with the SPARQL query above.

## dbt

There is no dbt adapter for Virtuoso: nothing named `dbt-virtuoso`, `dbt-openlink` or `dbt-openlink-virtuoso` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for Virtuoso.

## Public server

There is no public Virtuoso SQL port to try (public Virtuoso instances such as DBpedia offer only their HTTP SPARQL endpoint). Use the Docker setup in `scripts/live/compose.yml` (profile `virtuoso`): OpenLink's `openlink/virtuoso-opensource-7` image, with `DBA_PASSWORD` setting the `dba` password and a small demo seed (catalog `Demo`, owner `demo`, and the graph `<urn:studio:demo>`).

## Tested

- 32 unit tests for the main half (descriptor, settings, validation, the driver jar setting, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop answered by the helper and by killing it, crashes, non-JSON and timeouts, the statement splitter with strings, `{ }` blocks and SPARQL IRIs and comments, SPARQL string escapes, the row cap, results, update counts, error hints, Test Connection, the Data tree with one and several catalogs, type labels, the catalog picker; and, when a Java 11+ is present, the real helper with the bundled driver) and 5 for the form.
- Live, against **Virtuoso Open Source 07.20.3243** (`openlink/virtuoso-opensource-7`, Docker) with the bundled driver 3.123 on Java 21: 17 of 17 checks pass (check data, Test Connection, typed rows with an exact 64-bit id and Unicode text, a notebook cell, an error, the Data tree, the catalog picker, the server version, keys, a foreign key, an identity column and a view in the Data tree, system tables hidden and shown, all catalogs with `catalog.owner` schemas and Studio's quoted name, `LONG NVARCHAR`, `VARBINARY` and `COUNT(*)` values, a procedure body with `;` inside braces then a call, SPARQL insert and a capped SPARQL notebook cell with text beyond ASCII, the `LIMIT` and `SPARQL` hints, Stop with the statement gone on the server, the query timeout, a wrong password and a missing driver jar).

## Logo

`assets/logo.svg` is a plain tile with the letters Vo and a small graph, drawn for this extension. It is not OpenLink's or Virtuoso's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/virtuoso-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- virtuoso          # from the repository root: builds dist/rosetta-studio.virtuoso-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0. The bundled Virtuoso JDBC driver is OpenLink Software's, GPL-2.0 with the Client Protocol Driver exemption, unmodified (`vendor/LICENSES.md`).
