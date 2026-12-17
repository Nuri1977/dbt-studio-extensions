# Changelog

## 0.1.0

- Mimer SQL connection: tile, form (host, port 1360, database `mimerdb`, user `SYSADM` and password, an optional schema with a "List schemas" picker; JDBC driver jar, Java executable and query timeout under Advanced settings, which start open while no driver jar is set), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/mimersql-helper.jar`, source in `helper/src`) with the Mimer JDBC driver the user downloads (`com.mimer.jdbc:mimjdbc` 11.0.4 on Maven Central; not bundled, its licence does not allow it), or a Mimer SQL installation's `/usr/lib64/mimjdbc3.jar`, speaking JSON lines over stdin and stdout, on the user's Java 11 or later. Test Connection explains when no driver jar or no Java 11+ is found.
- Mimer SQL: several statements separated by `;` run in order (strings, quoted names, comments and `BEGIN ... END` bodies of procedures, functions and triggers respected) and the last result is shown; Studio's notebook row cap becomes `FETCH FIRST n ROWS ONLY`; a `LIMIT` or `TOP` gets a hint.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `DECIMAL` (text), dates, timestamps and intervals as Mimer's text, `BOOLEAN`, binary, `BLOB` and `BUILTIN.UUID` as `\x` hex, `CLOB` and `NCLOB` as text; up to 10,000 rows.
- Stop cancels the statement on the server (`Statement.cancel()`) and ends the helper, which frees the session; an optional query timeout ends long statements (`HYT00`). Hints for a full server (the free licence allows two signed-in users), a failed handshake, an unknown database, a wrong login and an older driver without `SET SCHEMA`.
- Data tree: user schemas, tables, views and synonyms, columns with Mimer's types and nullability, primary keys and foreign keys, from JDBC metadata.
- No dbt profile (no dbt adapter for Mimer SQL) and no Rosetta JDBC URL.
