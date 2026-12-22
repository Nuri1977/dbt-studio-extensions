# Microsoft Access for Rosetta Studio

Adds **Microsoft Access** database files (`.accdb`, `.mdb`) as a database connection, on Windows, macOS and Linux, without Microsoft Access, the Access database engine or an ODBC driver.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Microsoft Access** | `msaccess` | a small Java helper in the extension with the **UCanAccess** JDBC driver (5.4.0, bundled with Jackcess, Jackcess Encrypt, HSQLDB and Bouncy Castle), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **Access SQL** in the SQL Editor and Notebooks (with **Stop**), and shows the file's tables, its saved select queries (as views) and their columns with keys in the Data tree.

## Why a Java helper

An Access database is a file, not a server. Microsoft's own engine for it (ACE) runs only on Windows, and there is no Access driver for Node. UCanAccess is an open-source, pure Java JDBC driver that reads and writes the file itself: Jackcess reads the Access format, and HSQLDB runs the SQL on a copy of the tables that UCanAccess keeps in memory and writes changes back to the file. So the extension carries:

- `helper/msaccess-helper.jar`: two small Java classes (source in `helper/src/studio/msaccess/`, built for Java 11 by `helper/build.sh`);
- `vendor/`: UCanAccess and the libraries it needs, unchanged from Maven Central (see `vendor/LICENSES.md`).

For each request (Test Connection, a query, the Data tree) Studio starts `java -cp <the jars> studio.msaccess.AccessHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Each request opens the file anew, so **each run is its own session**, with auto-commit: a change is written to the file when its statement ends. Opening reads the file's tables into memory first, which takes under a second for a small file and longer for a big one.

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.msaccess-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick Microsoft Access, choose the file with **Browse...** and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| File | empty | The full path of the database: `.accdb` (Access 2007 and later), `.mdb` (Access 2000-2003), or their compiled forms `.accde` and `.mde`. **Browse...** opens the file dialog. `~/` stands for the home folder. Not a JDBC URL, and no `;properties`. |
| Password | empty | Only for a file protected by a **database password** (or `.mdb` encryption). Stored in Studio's keystore. Access files have no users. |
| Open read-only | Off | The file is opened read-only and is **never written**: every change is refused ("read-only SQL-transaction"). Use it for a file on a read-only share, or to be sure a shared file is not changed. |
| Create the file if it does not exist | Off | The first run makes a new, empty database at that path (`.accdb` in the Access 2010 format, `.mdb` in the Access 2000 format). Leave it off so a typo is an error, not a new file. It cannot be ticked together with Open read-only. |
| Advanced: Java executable | empty | Above. |
| Advanced: Java memory (MB) | 1024 | The most memory the helper may use (`-Xmx`), 128 to 65536. Raise it for a big file. |
| Advanced: Query timeout (seconds) | empty | Optional. Sent with each statement (`Statement.setQueryTimeout`): a statement that runs longer is ended ("timeout reached"). |
| Advanced: Keep the working copy on disk | Off | UCanAccess's `memory=false`: the copy of the tables goes to temporary files instead of memory, for files too big for the Java memory. Slower. |

Two connections to the same file are the same target (on Windows and macOS without regard to case).

## Writing queries

Queries are **Access SQL**, as UCanAccess understands it, sent as typed:

```sql
SELECT TOP 5 name, city, balance FROM customers ORDER BY balance DESC;
SELECT city, COUNT(*) AS customers, SUM(balance) AS total FROM customers GROUP BY city ORDER BY total DESC;
SELECT o.order_id, c.name, o.amount, o.status FROM orders AS o INNER JOIN customers AS c ON o.customer_id = c.id WHERE o.order_date >= #2026-03-01#;
SELECT name, IIf(active, 'active', 'inactive') AS state, Format(joined, 'yyyy-mm-dd') AS since, Nz(notes, '-') AS notes FROM customers WHERE name LIKE 'A*';
SELECT * FROM city_totals;
```

- Names with spaces or signs go in **`[square brackets]`**: `[Order Details]`, `[Unit Price]`. Names keep their case and are matched without regard to case.
- **`TOP n`** for a row limit (`LIMIT n OFFSET m` works too); `#2026-01-31#` date literals; `True`/`False`; `&` to join text; `IIf`, `Nz`, `Switch`, `Format`, `DateAdd`, `DateDiff`, `DatePart`, `Len`, `Mid`, `UCase` and the other Access functions UCanAccess provides; `LIKE` with `*` and `?` (or `%` and `_`). Text in single or double quotes.
- **Saved select queries** of the file are views: `SELECT * FROM city_totals`. UCanAccess cannot make a new one (`CREATE VIEW` answers "Feature not supported"); make them in Access. Action queries and queries with parameters are not shown.
- `CREATE TABLE`, `ALTER TABLE`, `INSERT`, `UPDATE` and `DELETE` work and are written to the file (Access types: `COUNTER`, `TEXT(n)`, `MEMO`, `LONG`, `DOUBLE`, `CURRENCY`, `DATETIME`, `YESNO`, ...). The system tables (`MSys*`) are not shown.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a `[name]`, a `` `name` `` or a comment does not split); the last result is shown. A trailing `;` is fine.
- Notebooks: Studio's row-cap wrapper is taken off and becomes the helper's row limit, so the query runs as written (with `TOP`, `#dates#` and `IIf` left alone, and the column names in their own case).

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `BYTE`, `INTEGER`, `LONG`, `SINGLE` and `DOUBLE` as numbers; `LARGE NUMBER` (BigInt) as a number when it fits JavaScript's safe range, else as exact text; `CURRENCY` and `DECIMAL` as exact text (`1250.5000`); `YES/NO` as true or false.
- `DATE/TIME` as `2026-01-31 00:00:00` (Access stores no time zone; never shifted).
- `OLE OBJECT` and binary columns as `\x` hex (the first 4,096 bytes); `MEMO` as text (the first million characters); attachments and multi-value fields as text.
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Stop tells the helper to cancel: it calls `Statement.cancel()` (HSQLDB ends the running statement and rolls it back), answers **"Query cancelled"** at once and ends; it waits up to four seconds for a statement that is already writing its changes to the file, so that write is not cut off in the middle (the helper is killed if it has not ended eight seconds later). Live: Stop, pressed 2.5 s into a count over a nine-way cross join, answered at once, and the next query ran normally. A **query timeout** ends long statements by itself: live, a 2-second timeout ended the same count after about 4 s (most of it opening the file).

## Data tree

- One schema, `PUBLIC`, with the file's **tables** and its **saved select queries** (as views), from UCanAccess's JDBC metadata.
- Columns in the words of Access's table design: `AUTONUMBER`, `TEXT(60)`, `MEMO`, `LONG`, `INTEGER`, `BYTE`, `DOUBLE`, `SINGLE`, `CURRENCY`, `DECIMAL(18,2)`, `DATE/TIME`, `YES/NO`, `OLE OBJECT`, `REPLICATION ID`, `ATTACHMENT / MULTIVALUE`; a query's columns show their SQL type. Nullability, AutoNumber columns as auto-increment, primary keys and foreign keys (the file's relationships).
- The Data tree menu's SQL uses `[brackets]` and `TOP n`, which Access SQL understands.

## Limits

- Access files are made for one writer at a time. UCanAccess reads the whole file when a run starts and writes changes back when a statement ends; **do not change the same file in Access (or another program) while a run writes to it**. Reading a file that is open elsewhere works; tick **Open read-only** to be sure nothing is written.
- A file larger than the Java memory needs **Java memory (MB)** raised or **Keep the working copy on disk** ticked.
- Not tested here: files protected by a database password (no such file could be made on Linux; the password goes to Jackcess Encrypt as UCanAccess's own opener does), linked tables, and files from Access 97 and older.

## dbt

There is no dbt adapter for Access: nothing named `dbt-access`, `dbt-msaccess`, `dbt-ms-access` or `dbt-ucanaccess` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for Access.

## Public database

Access databases are files, so there is no server to try: point the connection at any `.accdb` or `.mdb` file, or tick **Create the file if it does not exist** to start a new one.

## Tested

- 25 unit tests: 21 for the main half (descriptor, the file picker channel, the bundled jars, settings, validation, finding Java and its version, the helper protocol with a stand-in `java`: answer, heap and class path, Stop, crashes, running out of memory, non-JSON and timeouts, the statement splitter, the row cap, results, update counts, error hints, Test Connection, the Data tree, Access type labels, and, when a Java 11+ is present, the real helper on a new file with a read-only check) and 4 for the form.
- Live, with UCanAccess 5.4.0 on Java 21, on new `.accdb` and `.mdb` files and on a copy of a demo file with saved queries: 15 of 15 checks pass (check data, Test Connection, typed rows, a notebook cell, an error, the Data tree with Access types, keys and a relationship, the Data tree menu's SQL, Access functions and `#dates#`, several statements with a `;` in a string, read-only with the file left unchanged, Stop, the query timeout, the `.mdb` format, a missing file, a file that is not Access and a relative path, and saved select queries as views).
- The helper is built for Java 11; UCanAccess 5.4.0 and HSQLDB 2.7 need Java 11 or later.

## Logo

`assets/logo.svg` is a plain tile with the letters Ac, drawn for this extension. It is not Microsoft's logo. Microsoft and Access are trademarks of Microsoft Corporation; this extension is not made or endorsed by Microsoft.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/msaccess-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- msaccess          # from the repository root: builds dist/rosetta-studio.msaccess-<version>.zip
MSACCESS_JAVA=java npm run test:live -- msaccess    # from the repository root: the live tests
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0, like UCanAccess and Jackcess they run with; HSQLDB is under its BSD style license and Bouncy Castle under the MIT License (`vendor/LICENSES.md`).
