# Changelog

## 0.1.0

- CUBRID connection: tile, form (host, port 33000, database name, user `dba` and password, owners in the Data tree with a "List owners" picker; query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run through the CUBRID broker with its CAS protocol (version 7) written in plain JavaScript after the BSD-licensed CUBRID JDBC driver's source: handshake (including a move to the CAS port the broker names), open database, `PREPARE`, `EXECUTE`, `FETCH`, `READ_LOB`; no driver or Java to install. Each run opens its own connection with auto-commit.
- CUBRID SQL: several statements separated by `;` run in order (strings, quoted names, brackets and comments respected) and the last result is shown; Studio's notebook wrapper is taken off and its cap is the number of rows fetched; DML answers the rows changed.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `NUMERIC` (text), dates and times as text, zoned types with the zone CUBRID sends, bits as `0x` hex, collections as `{...}`, `CLOB` as text and `BLOB` as hex (up to 64 KB each); up to 10,000 rows.
- Stop answers at once and asks the broker to cancel the connection's running statement; an optional query timeout makes the server end long statements.
- Data tree: tables and views per owner (partitions left out), columns in order with CUBRID types, nullability and `AUTO_INCREMENT`, primary keys and foreign keys.
- No dbt profile (no dbt adapter for CUBRID).
