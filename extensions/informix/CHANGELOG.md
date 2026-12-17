# Changelog

## 0.1.0

- IBM Informix connection (SQLI listener): tile, form (host, port 9088, optional server name, user `informix` and password, database with a "List databases" picker, "Double quotes name tables and columns" on by default; JDBC driver jar, Java executable, query timeout and connection properties under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/informix-helper.jar`, source in `helper/src`) with the IBM Informix JDBC driver that the user downloads from Maven Central (`com.ibm.informix:jdbc`; not bundled because its licence does not clearly allow it), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains a missing driver jar or Java.
- Informix SQL: several statements separated by `;` run in order (strings, quoted names and `--`, `/* */` and `{ }` comments respected) and the last result is shown; Studio's notebook row cap becomes the driver's row limit, so the query runs as typed; a `TOP` or (on old servers) a trailing `LIMIT` gets a hint, and so do a wrong database, password, server name or locale.
- Results: exact `INT8`/`BIGINT`/`SERIAL8` (text outside JavaScript's safe range) and `DECIMAL`/`MONEY` (text), whole-number `DECIMAL` such as `COUNT(*)` as numbers, `DATE`, `DATETIME` and `INTERVAL` as Informix's text, `BOOLEAN`, `BYTE` and `BLOB` as `\x` hex, `TEXT`, `LVARCHAR` and `CLOB` as text; up to 10,000 rows.
- Stop answers at once and ends the helper, which closes the connection, and the server ends the statement (the driver's `Statement.cancel()` is sent but the server does not act on it); an optional query timeout ends long statements the same way.
- Data tree: the database's tables, views, synonyms and external tables by owner (not the system catalog), columns with types, nullability and serial columns, primary keys and foreign keys.
- No dbt profile (no dbt adapter for Informix) and no Rosetta JDBC URL.
