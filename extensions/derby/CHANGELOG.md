# Changelog

## 0.1.0

- Apache Derby connection (network server): tile, form (host, port 1527, database name, user `app` and password, "create the database" off by default, an optional schema with a "List schemas" picker; Java executable and query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/derby-helper.jar`, source in `helper/src`) with Derby's own JDBC client (`derbyclient` and `derbyshared` 10.15.2.0, bundled), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains when no Java 11+ is found.
- Derby SQL: several statements separated by `;` run in order (strings, quoted names and comments respected) and the last result is shown; Studio's notebook row cap becomes `FETCH FIRST n ROWS ONLY`; a `LIMIT` or `WITH` gets a hint.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `DECIMAL` (text), dates and timestamps as Derby's text, `BOOLEAN`, bit data and `BLOB` as `\x` hex, `CLOB` as text; up to 10,000 rows.
- Stop answers at once and ends the helper, which closes the connection (Derby's client does not support `Statement.cancel()`); an optional query timeout makes the server end long statements (`XCL52`).
- Data tree: user schemas, tables, views and synonyms, columns with types, nullability and identity columns, primary keys and foreign keys, from JDBC metadata.
- No dbt profile (no dbt adapter for Derby) and no Rosetta JDBC URL.
