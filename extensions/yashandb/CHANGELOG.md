# Changelog

## 0.1.0

- YashanDB connection: tile, form (host, port 1688, user `SYS` and password, optional schema with a "List schemas" picker and "Show only this schema in the Data tree"; JDBC driver jar, Java executable, query timeout and connection properties under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/yashandb-helper.jar`, source in `helper/src`) with the bundled YashanDB JDBC driver (`vendor/yashandb-jdbc-1.10.19.jar`, Apache 2.0, from Maven Central) or another `yashandb-jdbc` jar the user points to, speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains a missing Java or driver jar.
- Oracle-style SQL: several statements separated by `;` or by a line holding only `/` run in order (strings, quoted names and comments respected), PL/SQL blocks and stored procedures are sent whole, and the last result is shown; Studio's notebook row cap becomes the driver's row limit, so the query runs as typed; a wrong login, a locked user, a wrong schema, a lower-case quoted name and an unknown table get hints.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `NUMBER`/`DECIMAL` (text), whole numbers as numbers, `DATE` and `TIMESTAMP` as the wall-clock text, `BOOLEAN` as true/false, `CLOB` as text, `BLOB` and `RAW` as `\x` hex; up to 10,000 rows.
- Stop answers at once: the helper sends `Statement.cancel()`, which YashanDB acts on at once, and ends, which closes the connection; an optional query timeout ends long statements the same way.
- Data tree: tables, views and synonyms of every schema but YashanDB's own and `PUBLIC` (or of the connection's schema only), columns with types and nullability, primary keys, foreign keys and identity columns.
- No dbt profile (there is no dbt adapter for YashanDB on PyPI) and no Rosetta JDBC URL.
