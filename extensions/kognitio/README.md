# Kognitio for Rosetta Studio

Adds **Kognitio** (version 8, the in-memory analytical platform, including the free-to-use edition in the `kognitio/kognitio` Docker image) as a database connection, over Kognitio's own network protocol (TCP port 6550).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Kognitio** | `kognitio` | a small Java helper in the extension with **your own Kognitio JDBC driver** (`KognitioJDBC.jar`, not bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **Kognitio SQL** in the SQL Editor and Notebooks (with **Stop**), and shows its schemas, tables, views and columns with keys in the Data tree.

## Why a Java helper, and why the driver is not bundled

Kognitio's server speaks a protocol of its own, which only Kognitio's own client libraries speak: the **Kognitio JDBC driver** (pure Java) and the native Kognitio ODBC driver. There is no Node client. So the extension carries:

- `helper/kognitio-helper.jar`: one small Java class (source in `helper/src/studio/kognitio/KognitioHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`).

The **Kognitio JDBC driver is not inside the extension**. It is Kognitio Ltd's software under the Kognitio Software License Agreement, which does not allow passing it on, and it is not published on a public package repository. Use the copy you already have:

1. **From Kognitio's client tools**, which install `KognitioJDBC.jar` with the other clients.
2. **From a Kognitio server**: every installation has it at `/opt/kognitio/wx2/current/java/KognitioJDBC.jar`. From the Docker image: `docker cp <container>:/opt/kognitio/wx2/current/java/KognitioJDBC.jar .`
3. In the connection form, open **Advanced settings** and set **JDBC driver jar** to that file (or to the folder holding it). When the setting is empty, `/opt/kognitio/wx2/current/java/KognitioJDBC.jar` of a Kognitio installation on this computer is used if it exists; otherwise Test Connection says where to get the driver.

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp <helper jar>:<driver jar> studio.kognitio.KognitioHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET SCHEMA` does not carry over to the next run (use the form's Schema, or put the statements in one run).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.kognitio-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed, and have your `KognitioJDBC.jar` at hand (above).
3. **Connections → Add**, pick Kognitio, fill in the form (with **JDBC driver jar** under Advanced settings) and press **Test Connection**.

## The server

Kognitio is free to use without a licence key on systems with less than 512 GB of memory. The `kognitio/kognitio` image starts an empty container; a system is made once with the image's own scripts (accepting the Kognitio EULA with `accept_eula`):

```
docker run -d --name kognitio --memory 5g --shm-size 4g -p 6550:6550 -v kognitio-data:/data kognitio/kognitio:8.2.4
docker exec kognitio accept_eula
docker exec kognitio kognitio-cluster-init studio 1 10 -      # system id, storage volumes, GB per volume, no licence key
docker exec kognitio kognitio-create-database <sys password>
```

The administrator is `SYS` with that password. After the container restarts, start the database again with `docker exec kognitio wxserver start` (the image's entrypoint starts only the service daemon).

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `6550` | The server (no JDBC URL). |
| User / Password | `SYS` / empty | Stored in Studio's keystore. |
| Schema | empty | Optional. Set with `SET SCHEMA` at the start of each run, so unqualified names find it first. A plain name is folded to upper case like any unquoted name (`studio_demo` is the schema `STUDIO_DEMO`); any other name is used exactly. **List schemas** fills a picker from the database (`SYS` and `ODBC` left out). |
| Encryption | On | **On**: the session is encrypted and the server's certificate is checked (Kognitio 8.2.4 and later); **Off**: a plain session, for a test server on a network you trust. |
| Advanced: JDBC driver jar | empty | **Needed** unless Kognitio is installed on this computer: your `KognitioJDBC.jar`, or a folder holding a `KognitioJDBC*.jar`. Advanced settings start open while it is empty. |
| Advanced: Trust store or server certificate | empty | With Encryption on: the server's **PEM certificate** (`servercert-<system id>.pem` in `/opt/kognitio/wx2/etc` on the server), or a JKS/PKCS12 trust store that holds it. Empty: Java's own trust store, which only works for a certificate signed by a public authority. A PEM file is written into a trust store of that run only (in the temp folder, with a random password) and deleted afterwards. |
| Advanced: Trust store password | empty | Only for a JKS/PKCS12 trust store; a PEM certificate needs none. It is saved with the connection settings (not in the keystore), so prefer the PEM certificate. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. A statement that runs longer is cancelled on the server and ends with "Query timeout: the statement ran longer than n seconds". Kognitio's driver does not act on `Statement.setQueryTimeout`, so the helper cancels the statement itself. |

## Writing queries

Queries are **Kognitio SQL**, sent as typed:

```sql
SELECT id, name, city, signed_up, balance FROM studio_demo.customers ORDER BY id;
SELECT city, COUNT(*) AS customers, SUM(balance) AS balance FROM studio_demo.customers GROUP BY city ORDER BY balance DESC;
SELECT TOP 2 * FROM studio_demo.customers ORDER BY balance DESC;
SELECT * FROM studio_demo.customers ORDER BY signed_up LIMIT 2;
SELECT USER, CURRENT_SCHEMA, CURRENT_TIMESTAMP FROM sys.ipe_system;
```

- **LIMIT n** or **TOP n** cap rows (`FETCH FIRST n ROWS ONLY` works too). There is **no OFFSET**: number the rows with `ROW_NUMBER() OVER (ORDER BY ...)` instead. An `OFFSET` gets Kognitio's syntax error plus that hint.
- Unquoted names are folded to **upper case**, so results come back with upper-case column names (`ID`, `NAME`). `SELECT 1` works without a table; the catalog is in `SYS` (`SYS.IPE_TABLE`, `SYS.IPE_COLUMN`, `SYS.IPE_SCHEMA`).
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name, a comment or an external script body `S'EOF( ... )EOF'` does not split); the last result is shown. A trailing `;` is fine.
- Notebooks: Kognitio does not keep the `ORDER BY` of a derived table, so Studio's row-cap wrapper is turned into `LIMIT n` on the query itself, which keeps its order (a query that ends with its own `LIMIT k` gets `LIMIT` of the smaller of the two).

## Results

- Columns are the query's labels in order, with their JDBC type codes. Repeated names get `_2`, `_3`; an unnamed one is called `column<n>`.
- `TINYINT`, `SMALLINT`, `INTEGER`, `REAL`, `DOUBLE PRECISION` as numbers; `BIGINT` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL`/`NUMERIC` as exact text (`12.50`).
- `DATE`, `TIME`, `TIMESTAMP` and intervals as the text Kognitio gives (`2026-01-02`, `2026-03-04 05:06:07.5`), never shifted into another time zone.
- `BINARY` and `VARBINARY` as `\x` hex (the first 4,096 bytes); `CHAR`, `VARCHAR` and `NVARCHAR` as text, national characters as they are.
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Kognitio runs a query when its first row is fetched, and its JDBC driver sends `Statement.cancel()` to the server while it runs, which ends it with `RS2003` "Query aborted". So Stop:

1. tells the helper to cancel; it calls `Statement.cancel()`, answers **"Query cancelled"** at once and ends, which closes the session (the helper is killed if it has not ended five seconds later);
2. the server ends the query. Live: Stop answered within 2.5 s of the start of a count over a cross join that runs for hours, and two queries right after it worked.

A **query timeout** (advanced settings) ends long statements by itself. Live: a 2-second timeout ended the same count after about 2 s, and the next query worked.

## Data tree

- Every schema except Kognitio's own (`SYS`, `ODBC`); its tables and views, from JDBC metadata (Kognitio's driver answers it from the `SYS.IPE_` catalog tables).
- Columns with their types (`VARCHAR(40)`, `NVARCHAR(40)`, `CHAR(4)`, `DECIMAL(10,2)`, `TIMESTAMP(3)`, `VARBINARY(4)`) and nullability; primary keys and foreign keys (Kognitio's foreign keys have no names, so they are called `<table>_<column>_fk`).
- The Data tree menu's SQL uses double quotes and `LIMIT`, which Kognitio understands.

## dbt

There is no dbt adapter for Kognitio: nothing named `dbt-kognitio` (or similar) is on PyPI. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for Kognitio.

## Public server

No public Kognitio server to try without signing up was found. Use the Docker image above, or `scripts/live/compose.yml` (profile `kognitio`).

## Tested

- 30 unit tests: 25 for the main half (descriptor, settings, validation, finding the driver jar and Java, the helper protocol with a stand-in `java`: answer, class path with the driver, Stop, crashes, non-JSON and timeouts, the statement splitter with a script body, the notebook row cap, results, update counts, error hints for the server, the certificate, the login, the schema, `OFFSET` and the query timeout, Test Connection, the Data tree, type labels, the schema picker; and, when a Java 11+ is present, the real helper with a jar that holds no Kognitio driver, and with a stand-in driver that shows the trust store made from a PEM certificate, Encryption off and a trust store without its password) and 5 for the UI half (module id, tile and descriptor, the form, the trust store fields with Encryption off, saving and defaults).
- Live, against **Kognitio 8.02.04** (`kognitio/kognitio:8.2.4`, free to use) with the image's own `KognitioJDBC.jar` 8.02.04 on Java 21: 18 of 18 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree, the schema picker, a `WITH` query and a query without a table, keys, a foreign key, Kognitio types and a view in the Data tree, timestamp, binary and national text values, several statements with a `;` in a string, `LIMIT` and `TOP` and the notebook cap keeping `ORDER BY`, the `OFFSET` hint, Stop, the query timeout, a wrong password, an unknown user and a missing schema, a missing driver jar, Encryption on without the certificate (the hint) and with the server's PEM certificate).

## Logo

`assets/logo.svg` is a plain tile with the letters Kg, drawn for this extension. It is not Kognitio's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/kognitio-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- kognitio          # from the repository root: builds dist/rosetta-studio.kognitio-<version>.zip
```

## License

The extension, the helper's source and the helper jar are MIT. The Kognitio JDBC driver is Kognitio Ltd's, under its own licence, and is not part of the extension.
