# Changelog

## 0.1.0

- SnappyData (TIBCO ComputeDB) connection: tile, form (host, port 1527, user `app` and password, "load balance" off by default, an optional schema with a "List schemas" picker; Java executable and query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/snappydata-helper.jar`, source in `helper/src`) with SnappyData's own JDBC client (`snappydata-jdbc_2.11` 1.3.1 and the jars it needs, unshaded, bundled), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains when no Java 11+ is found. The client's logging goes to standard error, and it writes no log files.
- SnappyData SQL (Spark SQL with `LIMIT`, `WITH` and window functions): several statements separated by `;` run in order (strings, quoted and backticked names and comments respected) and the last result is shown; Studio's notebook row cap runs as it is.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `DECIMAL` (text), dates and timestamps as the client's text, `BOOLEAN`, binary and `BLOB` as `\x` hex, `CLOB` (Spark's `STRING`) as text; up to 10,000 rows.
- Stop answers at once: statements the store runs itself are cancelled in the cluster; queries the Spark engine runs go on there until they end. An optional query timeout ends long store statements (`XCL52`).
- Errors without the Spark engine's remote stack trace, with the cause of a failed connection and hints (server not reachable, load balancing behind Docker or NAT, unknown host, missing schema, query timeout).
- Data tree: user schemas, row, column and other tables and views, columns with types and nullability, primary keys and foreign keys, from JDBC metadata.
- No dbt profile (no dbt adapter for SnappyData) and no Rosetta JDBC URL.
