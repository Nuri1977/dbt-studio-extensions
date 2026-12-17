# Changelog

## 0.1.0

- HEAVY.AI connection: tile, form (host, HTTP port 6278, user and password, a database with a "List databases" check, HTTPS with an option to trust a self-signed certificate, an HTTP path and a query timeout), test, SQL Editor and Notebooks queries with Stop, Data tree with tables, views and columns.
- Queries over HeavyDB's Thrift API as Thrift JSON over HTTP (HEAVY.AI's own protocol on its HTTP port), with the client Thrift generates from HeavyDB's IDL (from `@heavyai/connector` 7.0.0) and Apache Thrift 0.23.0 bundled in `vendor/heavyai-thrift.js`; the HTTP requests use Node's own http and https. Nothing native.
- Results are read in columns and typed from HeavyDB's column types: BIGINT beyond 2^53 stays exact text, DECIMAL is text with its scale, DATE, TIME and TIMESTAMP(0/3/6/9) are text in UTC, BOOLEAN is true or false, arrays are lists and geometry is WKT text. At most 10,000 rows.
- Stop asks the server to interrupt the query (`interrupt`, from a second session), then drops the request; the query timeout does the same after the set seconds.
- A script runs statement by statement in one session and shows the last result. Notebooks: Studio's row cap is put on the query itself, so an ORDER BY keeps its order.
- Parser errors are cut to their first line; a wrong port, a wrong login, a missing database and HeavyDB's limits on sorting variable-length columns get a hint.
- Data tree: the connection's database as the top level, its tables and views with column types (`get_tables_meta`, with `get_table_details` where a server leaves the columns out).
- No dbt profile: there is no dbt adapter for HEAVY.AI (`capabilities.dbt: false`).
- Tested against OmniSciDB 5.10.2 (the open-source CPU image, `omnisci/core-os-cpu`).
