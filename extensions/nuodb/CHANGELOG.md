# Changelog

## 0.1.0

- NuoDB connection: tile, form (host, admin port 48004, database name, user `dba` and password, "Connect directly to a transaction engine" off by default, an optional schema with a "List schemas" picker; connection properties, Java executable and query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/nuodb-helper.jar`, source in `helper/src`) with NuoDB's JDBC driver (`com.nuodb.jdbc:nuodb-jdbc` 24.3.2, BSD-3-Clause, bundled), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains when no Java 11+ is found.
- NuoDB SQL: several statements separated by `;` run in order (strings, quoted names and comments respected) and the last result is shown; Studio's notebook row cap becomes the driver's row limit, so the query runs as typed; a `TOP` gets a hint.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `DECIMAL` (text), dates and timestamps as the driver's text, `BOOLEAN`, binary and `BLOB` as `\x` hex, `CLOB` as text; up to 10,000 rows.
- Stop cancels the running statement (`Statement.cancel()`), answers at once and ends the helper, which closes the connection; an optional query timeout.
- Hints for the usual connection problems: the admin port refused, no running transaction engine, a transaction engine address that cannot be reached, `direct` with the admin port.
- Data tree: user schemas (not `SYSTEM`), tables and views, columns with types, nullability and identity columns, primary keys and foreign keys, from JDBC metadata.
- No dbt profile (no dbt adapter for NuoDB) and no Rosetta JDBC URL.
- Not yet tested against a running NuoDB database (current NuoDB images need a licence before a database can start); see the README.
