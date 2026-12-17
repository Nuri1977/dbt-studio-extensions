# Changelog

## 0.1.0

- OpenObserve connection: tile, form (host, port, base path, HTTPS, organization with a "List organizations" check, e-mail and password or service account token, time window, query timeout, `_timestamp` as date and time), test, SQL Editor and Notebooks queries with Stop, Data tree with the logs, metrics and traces streams and their fields.
- Queries over OpenObserve's search API (`POST /api/<org>/_search`), with Node's own http and https: nothing to bundle. Every search covers the connection's time window, or the range a `-- time_range:` comment names (a span, `all`, or two dates). Results are capped at 10,000 rows; numbers past 2^53 come back exact; column types come from the stream's schema.
- Streams named with their type (`logs.x`, `metrics.x`, `traces.x`), or alone: a name that is not a logs stream is found under the other types.
- The `_timestamp` OpenObserve adds to rows shows only when the select list asks for it.
- Requests: the stream list, a stream's schema, JSON records into a logs stream or metric points, and deleting one stream named in full.
- Stop drops the running search; a query timeout ends long searches on the server.
- No dbt profile: there is no dbt adapter for OpenObserve (`capabilities.dbt: false`). No Rosetta CLI URL: there is no JDBC driver.
- Tested against OpenObserve 1.2.0.
