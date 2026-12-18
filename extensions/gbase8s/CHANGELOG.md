# Changelog

## 0.1.0

- GBase 8s connection (SQLI listener): tile, form (host, port 9088, optional server name, user `gbasedbt` and password, database with a "List databases" picker, SQL mode GBase / Oracle compatible / MySQL compatible, "Double quotes name tables and columns" on by default; JDBC driver jar, Java executable, query timeout and connection properties under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/gbase8s-helper.jar`, source in `helper/src`) with the GBase 8s JDBC driver that the user downloads from Maven Central (`com.gbasedbt:jdbc`; not bundled because its licence does not clearly allow it), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains a missing driver jar or Java.
- Every session gets an explicit `SQLMODE` (GBase unless the form says otherwise), because the driver's own default refused Informix-style SQL such as `DATETIME YEAR TO SECOND` and `database:table`; a syntax error in the Oracle or MySQL mode says how to switch.
- GBase 8s SQL: several statements separated by `;` run in order (strings, quoted names and `--`, `/* */` and `{ }` comments respected) and the last result is shown; Studio's notebook row cap becomes the driver's row limit, so the query runs as typed; a wrong database, password, server name or locale gets a hint.
- Results: exact `INT8`/`BIGINT`/`SERIAL8` (text outside JavaScript's safe range) and `DECIMAL`/`MONEY` (text), whole-number `DECIMAL` as numbers, `DATE`, `DATETIME` and `INTERVAL` as the server's text, `BOOLEAN`, `BYTE` and `BLOB` as `\x` hex, `TEXT`, `LVARCHAR` and `CLOB` as text, non-ASCII text unchanged; up to 10,000 rows.
- Stop answers at once and ends the helper, which closes the connection, and the server ends the statement; an optional query timeout ends long statements the same way.
- Data tree: the database's tables, views, synonyms and external tables by owner, without the system catalog or GBase 8s's own catalog views (`user_*`, `dba_*`, `dual`, `v$...`, which sit at table ids below the catalog's ` VERSION` row), columns with types, nullability and serial columns, primary keys and foreign keys.
- No dbt profile (no dbt adapter for GBase 8s) and no Rosetta JDBC URL.
