# Parseable for Rosetta Studio

Adds **Parseable**, the open source log analytics database, as a database connection: a standalone server or the query node of a cluster, self-managed or the `parseable/parseable` Docker image, signed in with a Parseable user and password.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Parseable** | `parseable` | Parseable's HTTP API, with Node's `http` and `https`: SQL (Apache DataFusion) through `POST /api/v1/query` in a time range, or requests such as `GET /api/v1/logstream` | None (no adapter exists) | None (Parseable has no JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs SQL and requests in the SQL Editor and Notebooks (with **Stop**), and shows log streams and their fields in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.parseable-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to Parseable with Node's own `http` and `https`.
2. **Connections → Add**, pick Parseable, fill in the form and press **Test Connection**. It asks `GET /api/v1/about` (with the sign-in) that the server is Parseable, then lists the log streams. Parseable runs no SQL without a log stream, so there is no `SELECT 1`.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Without `http://` (it is taken off if pasted). |
| Port | `8000` | |
| Base path | (empty) | Only when a proxy serves Parseable under a path, such as `/logs`. |
| Use HTTPS | Off | On for a Parseable behind TLS. **Trust the server certificate** accepts a self-signed certificate. |
| User, Password | | A Parseable user. On the Docker image the admin is `P_USERNAME` / `P_PASSWORD`. |
| Time window | Last 7 days | The time range every query runs in: last 15 minutes, hour, 6 hours, 24 hours, 7, 30, 90 or 365 days, or all events (since 1970). |

**List log streams** shows the streams the user can read.

Parseable always asks for a sign-in, sent as `Authorization: Basic`. The user name and password also go to Studio's keystore (`db-user-<name>`, `db-password-<name>`) the way Studio's own forms do. A wrong password and a user without the right both answer HTTP 403, so the message names both. A user with the `reader` role on some streams sees only those, in the list and the Data tree; a query on another stream reads `User does not have access to stream- <name>`.

Not in 0.1.0: OIDC sign-in, and Parseable Cloud.

## dbt

There is no dbt adapter for Parseable on PyPI (`dbt-parseable` does not exist; `dbt-datafusion` targets a local DataFusion, not Parseable, and stopped at dbt 1.2), so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

Parseable has no JDBC driver, so the Rosetta CLI gets no URL.

## How queries run

### SQL (the default)

A statement goes to `POST /api/v1/query?fields=true` as `{ query, startTime, endTime }`, and the records become rows, in the column order Parseable sends. Fields that are null in an event are null in the grid. The SQL is Apache DataFusion's, close to PostgreSQL:

- Log streams are the tables: `SELECT level, message FROM app_logs`, or `public.app_logs` as the Data tree writes it. Quote names with `"double quotes"`; unquoted names fold to lower case, so a stream or field with capitals or a hyphen needs quotes (`"Web-Logs"`).
- Every event has `p_timestamp`, the time Parseable received it (UTC), and `p_src_ip` and `p_user_agent` of the sender.
- A query must read a log stream: `SELECT 1` alone is refused by Parseable, and the extension says so.
- One statement per request; several separated by `;` run in turn, and the grid shows the last one.
- Parseable's SQL only reads: there is no `INSERT`, `UPDATE`, `CREATE TABLE` or `information_schema`.
- JSON numbers sent to Parseable are kept as `Float64` (a status of 200 is a `Float64` field). Whole numbers past 2^53 in a result (a `BIGINT` cast) are kept as text, every digit.
- `COUNT(*)` may leave out events of the last minute or so (Parseable answers it from the files it has written); `COUNT(field)` counts them.
- A top-level `SELECT` (or `WITH ... SELECT`) without `LIMIT` gets `LIMIT 10000`.

Column types come from the schemas of the streams the statement reads (`Utf8`, `Float64`, `Int64`, `Boolean`, `Timestamp(Millisecond)`, `List(Utf8)` and so on); a computed column gets `Int64`, `Float64`, `Boolean`, `Timestamp` or `Utf8` from its values.

### The time range

Parseable answers a query only for the events whose `p_timestamp` falls in a time range, and it needs one with every query. The extension sends the connection's **Time window**, ending a minute ahead of now (so events that arrive while the query is sent, and a server clock a little ahead, are still in range). To change it for one run, put a `-- range:` line before the statement:

```
-- range: 30d
SELECT service, COUNT(level) AS errors FROM app_logs WHERE level = 'error' GROUP BY service

-- range: all
SELECT MIN(p_timestamp) FROM app_logs

-- range: 2026-12-01 to 2026-12-08T12:00:00Z
SELECT * FROM app_logs WHERE status >= 500 ORDER BY p_timestamp DESC
```

A range is a span back from now (`90m`, `12h`, `7d`, `2w`), `all`, or `<from> to <to>` where each end is a date or time (UTC unless it names a zone), a span, or `now`. The last `-- range:` line wins.

### Requests

A statement whose first line is `GET`, `POST`, `PUT` or `DELETE` and a path is a request, with an optional JSON body on the lines after it. A path without `/api/` gets `/api/v1` in front:

```
GET /logstream
GET /logstream/app_logs/schema
GET /logstream/app_logs/stats

PUT /logstream/app_logs

POST /logstream/app_logs
[{"level": "info", "service": "api", "message": "hello"}]

POST /query
{"query": "SELECT COUNT(level) AS n FROM app_logs"}
```

Answers become rows: a list is one row per item, a query answer its records, a schema one row per field (name, Arrow type, nullable), and a text answer (`Log stream created`) one row. A `POST /query` without `startTime` and `endTime` gets the run's time range.

Only these run: `GET` on any path under `/api/v1`, `POST /api/v1/query`, and, on one log stream named in full, `PUT /api/v1/logstream/<name>` (create), `POST /api/v1/logstream/<name>` (send events as JSON) and `DELETE /api/v1/logstream/<name>`. Everything else (retention, alerts, users and roles, `/ingest`) is refused; use the Parseable console or curl for those.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. DataFusion runs such a subquery but drops its `ORDER BY` (seen on Parseable 2.3), so the extension unwraps it: a `SELECT` without `LIMIT` gets `LIMIT n`, and anything else is cut to n rows as it is read. A `-- range:` line in a cell works as in the editor.

### Stop

**Stop** aborts the request and the grid reads `Query cancelled` at once. Parseable has no way to stop a running query, and in tests on 2.3.1 dropping the connection did not stop it on the server, so Parseable finishes the work it was given; the grid is free again at once.

### Data tree

The log streams the user can read (`GET /api/v1/logstream`) are tables under the schema `public` (DataFusion's default schema, so the Data tree's `SELECT * FROM public.<stream>` runs as it is). Columns are the stream's schema fields (`GET /api/v1/logstream/<name>/schema`), with their Arrow types, `p_timestamp` among them. A stream that has no events yet has no fields. Streams have no keys.

## Tested

- 28 unit tests with a stand-in for the HTTP API: the sign-in header, base path and TLS choice, Test Connection and its errors, the time window and the `-- range:` line, SQL through `/api/v1/query` with `LIMIT`, types from the stream schema and from values, big numbers, the notebook row cap, several statements, request parsing and which requests run, answers as rows, the Data tree, the stream list, error texts, the form and the keystore, and Stop.
- Live, against `parseable/parseable:latest` (v2.3.1) in Docker, `parseable local-store`: 13 of 13 checks pass (two log streams created and sent events through requests, Test Connection, typed rows, a notebook cell that keeps its `ORDER BY`, a clear error, the Data tree, the stream list, short errors for a bad field, a missing stream and `SELECT 1`, the time window and `-- range:` lines, the Data tree statement with `p_timestamp`, a `BIGINT` past 2^53 and DataFusion functions, requests and a refused write, field types, and Stop for a slow self join). A wrong password, HTTPS against the HTTP port, a closed port, a wrong base path and an unknown host each get a clear error. A user with the `reader` role on one stream sees only that stream and gets Parseable's message for another.
- Not tested: Parseable behind HTTPS, a distributed cluster, Parseable Cloud, and any public Parseable server.

## Logo

`assets/logo.svg` is a plain tile with log lines, a magnifier and the letters PB drawn for this extension. It is not the Parseable logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- parseable              # from the repository root: builds dist/rosetta-studio.parseable-<version>.zip
```
