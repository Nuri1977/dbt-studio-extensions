# Changelog

## 0.1.0

- Dameng DM8 connection: tile, form (host, port 5236, user `SYSDBA` and password, optional schema with a "List schemas" picker and "Show only this schema in the Data tree"; JDBC driver jar, Java executable, query timeout and connection properties under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/dameng-helper.jar`, source in `helper/src`) with the Dameng JDBC driver that the user points to (`DmJdbcDriver18.jar` from a DM8 installation or `com.dameng:DmJdbcDriver18` from Maven Central; not bundled because its licence is unclear), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains a missing driver jar or Java.
- DM SQL: several statements separated by `;` or by a line holding only `/` run in order (strings, quoted names and comments respected), PL/SQL blocks and stored procedures are sent whole, and the last result is shown; Studio's notebook row cap becomes the driver's row limit, so the query runs as typed; a wrong login, a locked user, a wrong schema, a lower-case quoted name and an unknown table get hints.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `DECIMAL`/`NUMBER` (text), whole numbers as numbers, `DATE` and `TIMESTAMP` as DM8's wall-clock text, `BIT` as true/false, `TEXT` and `CLOB` as text, `BLOB` and `IMAGE` as `\x` hex; up to 10,000 rows.
- Stop answers at once: the helper sends `Statement.cancel()`, which DM8 acts on within a few seconds, and ends, which closes the connection; an optional query timeout ends long statements the same way.
- Data tree: tables, views and synonyms of every schema but DM8's own (or of the connection's schema only), columns with types and nullability, primary keys, foreign keys and identity columns.
- No dbt profile (`dbt-dameng` 1.4.5 needs dbt Core 1.4) and no Rosetta JDBC URL.
