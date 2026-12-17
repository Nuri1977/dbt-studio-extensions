# Changelog

## 0.1.0

- Apache Drill connection (embedded or distributed Drillbits, self-managed or the `apache/drill` Docker image): tile, form (host, web port, HTTPS, sign-in with none, the web login (FORM) or HTTP basic (BASIC), a default schema with a "List schemas" picker, the workspaces whose files are listed, the JDBC user port for Rosetta), test (with the Drillbit's version), SQL Editor and Notebooks queries with Stop, Data tree.
- Talks to Drill's REST API with Node's own `http` and `https`, so it bundles no driver: Drill SQL through `POST /query.json`, one statement per request, the last result shown. `USE <schema>` in a run carries on to the statements after it.
- Values: `BIGINT` beyond 2^53 and `DECIMAL` keep every digit (as text), `DATE`, `TIME` and `TIMESTAMP` become Drill's text form (they travel as milliseconds), `MAP`, `DICT` and arrays become JSON text.
- Notebooks: Studio's row cap becomes Drill's own `autoLimit`, put on top of the query plan, so an `ORDER BY` keeps its order. Every result is capped at 10,000 rows the same way.
- Errors are read from the failed query's profile and cut down to Drill's message (no error id, log hint or Java stack); line numbers are as the user wrote them.
- Stop: each statement carries a marker comment; Stop finds the query among the running ones (`/profiles/running.json`, or `/profiles.json` on older Drillbits) and cancels it (`/profiles/cancel/<id>`), then drops the request.
- Data tree: views and the tables `INFORMATION_SCHEMA` lists (Hive, JDBC and other plugins) with their columns; the readable files and folders of the writable file workspaces (or the ones named in the form) as tables, with the columns Drill reads from them.
- No dbt profile: there is no maintained dbt adapter for Drill.
- Rosetta CLI JDBC URL (`jdbc:drill:drillbit=host:31010`, Drill JDBC driver).
- Tested live on Apache Drill 1.22.0 in Docker (embedded mode), with no sign-in, and with the htpasswd authenticator through both the web login and HTTP basic.
