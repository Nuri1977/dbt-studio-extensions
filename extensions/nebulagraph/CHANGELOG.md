# Changelog

## 0.1.0

- NebulaGraph 3.x connection: tile, form (host, graphd port 9669, TLS with an option to trust a self-signed certificate, user and password, space with a "List spaces" picker from `SHOW SPACES`), test, SQL Editor and Notebooks, Data tree.
- Talks to the graph service (graphd) with a Thrift client built into the extension (`thrift.js`: binary protocol, framed transport, `verifyClientVersion`, `authenticate`, `execute` and `signout`), so it bundles no driver. Each run has its own session, signed out at the end.
- Queries are nGQL, including openCypher `MATCH`, sent as typed; several statements separated by `;` run in one request and the last result is shown. Statements without a result answer one status row.
- Results: 64-bit integers exact (text outside JavaScript's safe range), vertices, edges and paths as the console writes them, lists, maps and sets the same way, dates, times and datetimes as ISO text in the server's time zone, durations as ISO 8601, geography as WKT. Up to 10,000 rows; Studio's notebook row cap becomes `LIMIT n` on a `MATCH` and `| LIMIT n` on `GO`, `LOOKUP`, `FETCH PROP`, `FIND PATH` and `GET SUBGRAPH`.
- Stop answers "Query cancelled" at once, then ends the server query with `SHOW LOCAL QUERIES` and `KILL QUERY (session=..., plan=...)` from a second connection in the run's session, and signs the session out.
- Data tree: graph spaces as schemas, tags and edge types as tables (`_vid`, or `_src`, `_dst` and `_rank`, as keys, then the properties from `DESCRIBE TAG` / `DESCRIBE EDGE` with their types, nullability, defaults and comments), index names on the indexed columns, and counts from the last statistics job. The Data tree menu's SQL (select rows, count, distinct values, count by value) runs as the matching `MATCH`.
- Clear errors for SQL typed by habit, console commands, a missing tag index, a wrong password, a missing space, a closed port and a TLS mismatch.
- No dbt profile (no dbt adapter for NebulaGraph) and no Rosetta JDBC URL.
- Tested live on NebulaGraph 3.8.0 in Docker: 15 of 15 checks pass.
