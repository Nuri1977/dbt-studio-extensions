# Changelog

## 0.1.0

- MonetDB connection: tile, form (host, port 50000, database name, user `monetdb` and password, a schema with a "List schemas" picker; "Show system tables" and query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree.
- Queries run over MonetDB's MAPI protocol 9 written in plain JavaScript: blocks, the challenge-response sign-in with salted hashes (SHA-512 on current servers), monetdbd's proxy round and redirects, handshake options (auto-commit, reply size, size header, time zone), client info, the query command, `Xexport` paging; no driver to install. Each run opens its own connection with auto-commit.
- MonetDB SQL: the editor's text goes to the server as one command and the last answer is shown; Studio's notebook wrapper is taken off and its cap is the reply size and the number of rows read; DML answers the rows changed.
- Results: exact `BIGINT` and `HUGEINT` (text outside JavaScript's safe range) and `DECIMAL` (text), dates, times, intervals, `UUID` and `INET` as the server's text, string escapes undone, `BLOB` as `0x` hex; up to 10,000 rows.
- Stop answers at once and ends the running query with `sys.stop` (found through the connection's client remark in `sys.queue()` and `sys.sessions`); an optional query timeout (`sys.setquerytimeout`) makes the server end long queries.
- Data tree: schemas, tables and views (system tables on request), columns in order with MonetDB types, nullability and `AUTO_INCREMENT`, primary keys and foreign keys.
- No dbt profile (no dbt adapter for MonetDB).
