# Changelog

## 0.1.0

- OrientDB connection: tile, form (host, port 2480, TLS on or off with "trust the server certificate", a pasted URL fills them and the database; user and password; database with a "List databases" picker; "show system classes"), Test Connection, a **Server info** button, SQL Editor and Notebooks, Data tree.
- Talks to OrientDB's HTTP REST API with Node's own `http`/`https` modules: no driver and nothing bundled.
- Test Connection asks `/server/version`, refuses a server that is not OrientDB, and signs in to the database (`/connect/<database>`) or, with no database, as a server user (`/server`); a missing database is named. After it, and on **Server info**, one line shows the version, Java, database and its vertex, edge and document classes.
- Queries are OrientDB SQL: one statement through `/command/<database>/sql`, several together as one SQL script through `/command/<database>/script` (LET, BEGIN / COMMIT, IF, WHILE), the last result shown. `--` comments are taken out. Queries get the row cap (10,000, or the notebook's) as the request's limit.
- Results: fields as columns with `@rid`, `@class` and `@version`; OrientDB's own types from `@fieldTypes`; LONGs exact; embedded documents, lists, maps and link bags as JSON text; the `ORDER BY` helper column left out.
- Stop: each request carries a marker comment; Stop finds it among the server's connections, interrupts it, kills the connection if it is still there and drops the request.
- Data tree: each database a schema; classes with `@rid` (typed by kind: vertex, edge, document), declared properties (inherited ones included, unique indexes marked), `out`/`in` of edge classes and links as references, vertex link bags and schema-less fields from a sample of 50 records, and record counts. System classes on request. The Data tree menu's `<database>.<class>` runs in that database.
- Clear messages for a wrong sign-in, a missing permission, a missing database or class, parse errors (without the parser's token list), the binary port, a server that is not reachable, and TLS set the wrong way round.
- No dbt profile (no dbt adapter for OrientDB) and no Rosetta JDBC URL.
