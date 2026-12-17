# Changelog

## 0.1.0

- DolphinDB connection (single node, or a data or compute node of a cluster): tile, form (host, port 8848, user `admin` and password; Java executable and query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/dolphindb-helper.jar`, source in `helper/src`) with DolphinDB's own Java API (`dolphindb-javaapi` 3.00.6.1, with `slf4j-api` and `slf4j-nop` 2.0.7, bundled), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains when no Java 11+ is found.
- DolphinDB script and SQL as typed; the value of the last statement is shown. Tables, scalars, vectors, pairs, sets, tuples, dictionaries and matrices become rows; Studio's notebook row cap is applied to any value; up to 10,000 rows, read in blocks so the rest is not transferred.
- Results: exact `LONG` (text outside JavaScript's safe range) and `DECIMAL` (text), temporal types in ISO order with every digit and no time zone, `BOOL`, nulls; DolphinDB's type names for the columns.
- Errors without the echo of the whole script, with hints for upper-case function names, `dfs://` paths used as schema names, a refused port and a wrong login.
- Stop cancels the job on the server from a second connection (`cancelConsoleJob`) and answers at once; an optional query timeout does the same when the time is up.
- Data tree: DFS databases as schemas with their tables and columns (types in order), and shared in-memory tables (stream tables too) under `(shared)`, read in one script on the server. The Data tree menu's SQL is turned into DolphinDB's (`loadTable(...)`, `count(*)`, `_"column"`).
- No dbt profile (no dbt adapter for DolphinDB) and no Rosetta JDBC URL.
