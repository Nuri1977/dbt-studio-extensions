# Changelog

## 0.1.0

- Firebird connection (Firebird 3.0, 4.0 and 5.0): tile, form (host, port 3050, database as a path on the server or an alias, user, password, role, character set), test, SQL Editor and Notebooks queries with Stop (the wire protocol's `op_cancel` on the statement's own attachment, or closing the attachment when the cancel cannot be sent), Data tree with the tables and views of the database from `RDB$RELATIONS` / `RDB$RELATION_FIELDS` / `RDB$FIELDS` (readable types such as `NUMERIC(18,2)`, `VARCHAR(40)`, `BLOB SUB_TYPE TEXT`), primary keys and foreign keys (`RDB$RELATION_CONSTRAINTS`, `RDB$INDEX_SEGMENTS`, `RDB$REF_CONSTRAINTS`) and identity columns. Firebird has no schemas, so the tree shows them under Studio's "default" group.
- Queries through the pure-JavaScript driver `node-firebird` (2.28.0, MPL-2.0), bundled unminified in `vendor/node-firebird.js`: SRP sign-in (Srp256 is Firebird 4/5's default) and wire encryption, so a stock Firebird 5 server needs no changes. `BIGINT`, `INT128` and the `NUMERIC` / `DECIMAL` values stored in them come back as exact text; `DATE`, `TIME` and `TIMESTAMP` as the text Firebird stored; text BLOBs as text, binary BLOBs and `BINARY` / `VARBINARY` as `0x...` hex.
- Each statement runs in a READ COMMITTED transaction of its own and is committed. Several statements in one run go one after the other; PSQL bodies (`EXECUTE BLOCK`, `CREATE PROCEDURE / TRIGGER / FUNCTION / PACKAGE ... AS ... END`) stay whole, and isql's `SET TERM` is understood.
- Notebooks: Studio's row cap becomes `FETCH FIRST n ROWS ONLY` on the query itself (Firebird has no `LIMIT`), so an ORDER BY keeps its order.
- dbt support: `dbt-firebird` profiles (`type: firebird`, `path`, `charset`, `role`, one thread), for the v1 (Python) engine.
- Rosetta CLI JDBC URL for Jaybird (`jdbc:firebird://host:port/<path or alias>?charSet=UTF-8`, with `roleName`).
