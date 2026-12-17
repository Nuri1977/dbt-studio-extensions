# Changelog

## 0.1.0

- HyperSQL (HSQLDB) 2.x connection through a HyperSQL server: tile, form (mode HSQL for a `Server` or HTTP for a `WebServer`, host, port 9001 / 80 following the mode, database alias `demo` or empty for the server's default database, user `SA` and password, TLS off by default, an optional schema with a "List schemas" picker; Java executable and query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/hsqldb-helper.jar`, source in `helper/src`) with HyperSQL's own JDBC driver (`hsqldb` 2.7.4, bundled), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains when no Java 11+ is found. Only server URLs are built (`hsql://`, `hsqls://`, `http://`, `https://`).
- HyperSQL SQL: several statements separated by `;` run in order (strings, quoted names and comments respected) and the last result is shown; Studio's notebook row cap runs as it is (`LIMIT`); hints for a quoted lower-case name, `SHOW`, a wrong user or password, a missing alias, the wrong mode, TLS trust and the query timeout.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `DECIMAL` (text), dates, times, timestamps and intervals as HyperSQL's text, `BOOLEAN`, `UUID` as text, binary and `BLOB` as `\x` hex, `CLOB` as text, `BIT` and `ARRAY` as text; up to 10,000 rows.
- Stop cancels the running statement on the server (`Statement.cancel()`, in HSQL and HTTP mode) and answers at once; an optional query timeout makes the server end long statements (`40502`).
- Data tree: user schemas, tables and views, columns with their declared types, nullability and identity columns, primary keys and foreign keys, from `INFORMATION_SCHEMA`.
- No dbt profile (no dbt adapter for HyperSQL) and no Rosetta JDBC URL.
