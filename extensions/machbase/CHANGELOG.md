# Changelog

## 0.1.0

- Machbase Neo connection (self-managed, edge or the `machbase/machbase-neo` Docker image): tile, form (host, HTTP port, HTTPS, sign-in with a user name and password, an API token or none, the time zone for date-times, the native port for Rosetta), test (with the engine's version), SQL Editor and Notebooks queries with Stop, Data tree.
- Talks to Machbase Neo's HTTP API with Node's own `http` and `https`, so it bundles no driver: with a password, the web login's token and `POST /web/api/query`; with an API token (or none), `POST /db/query`. One statement per request, the last result shown; comments in front of a statement are taken off (Machbase Neo decides from the first word whether a statement returns rows).
- Values: `LONG` and `ULONG` beyond 2^53 keep every digit (as text); `DATETIME` comes as text with nanoseconds in the chosen time zone; statements without rows answer the row count Machbase reports.
- Errors are Machbase's own message without its `MACHCLI-ERR-<n>` code; an unknown time zone says how to fix it.
- Stop: each statement carries a marker comment at its end; Stop finds it in `V$STMT` and cancels its session (`ALTER SYSTEM CANCEL SESSION`), then drops the request.
- Data tree: TAG, LOG, LOOKUP and VOLATILE tables under their owner, with Machbase's column types and roles (TAG NAME, BASETIME, SUMMARIZED, METADATA, primary keys); hidden partitions, `_RID` and Machbase Neo's own `_NEO_` tables left out.
- No dbt profile: there is no dbt adapter for Machbase.
- Rosetta CLI JDBC URL (`jdbc:machbase://host:5656/mhdb`, Machbase JDBC driver).
- Tested live on Machbase Neo 8.7.4 in Docker, with a password and with an API token.
