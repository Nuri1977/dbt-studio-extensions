# OpenObserve for Rosetta Studio

Adds **OpenObserve** as a database connection: the open source observability store for logs, metrics and traces, as the single binary, the `openobserve/openobserve` Docker image or a cluster, signed in with a user's e-mail and password or a service account and its token.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **OpenObserve** | `openobserve` | OpenObserve's HTTP API, with Node's `http` and `https`: OpenObserve SQL (`POST /api/<org>/_search`) over a time range, or requests such as `POST /<stream>/_json` | None | None (OpenObserve has no JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs OpenObserve SQL and requests in the SQL Editor and Notebooks (with **Stop**), and shows the organization's logs, metrics and traces streams with their fields in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.openobserve-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to OpenObserve with Node's own `http` and `https`.
2. **Connections → Add**, pick OpenObserve, fill in the form and press **Test Connection**. It signs in and reads the organization's logs streams (`GET /api/<org>/streams?type=logs`).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | Without `http://` (it is taken off if pasted). |
| Port | `5080` | The HTTP port. |
| Base path | (empty) | Only when OpenObserve runs with `ZO_BASE_URI`, or behind a proxy under a path. |
| Use HTTPS | Off | **Trust the server certificate** accepts a self-signed certificate. |
| Organization | `default` | The organization whose streams the connection reads. **List organizations** shows the ones the user can see. |
| E-mail, Password | | A user's e-mail and password, or a service account's e-mail and token. OpenObserve always asks for a sign-in. |
| Time window | Last 24 hours | The time range every search covers, unless a statement names its own (see below): 15 minutes, 1 hour, 6 hours, 24 hours, 7, 30, 90 or 365 days, or all time. |
| Query timeout | (empty) | Seconds after which OpenObserve ends a search on the server; empty for the server's default. |
| Show `_timestamp` as date and time | On | `_timestamp` (microseconds since the epoch) shows as `2026-12-17T08:22:26.972371Z`, in UTC. Off shows the number. |

The e-mail and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), as with Studio's own forms.

Not in 0.1.0: single sign-on (the enterprise edition's Dex or OIDC sign-in), and searching more than one organization from one connection.

## dbt

There is no dbt adapter for OpenObserve on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## How queries run

### OpenObserve SQL

A statement goes to `POST /api/<org>/_search` with the statement, the time range in microseconds and a row count (at most 10,000; a notebook cell's cap). The hits become rows, with the column order OpenObserve sends; an empty result keeps its columns (asked of `POST /api/<org>/result_schema`). Column types come from the stream's schema (`Utf8`, `Int64`, `Float64`, `Boolean`, `UInt64`); computed columns get theirs from their values. Whole numbers past 2^53 (a span's `start_time` in nanoseconds) are kept as text, every digit.

Name a stream with its type in front, as the Data tree's schemas do: `FROM logs.app_logs`, `FROM metrics.cpu_usage`, `FROM traces."default"`. A name alone is searched as a logs stream; when there is no logs stream of that name, the extension finds it under metrics, traces or enrichment tables and searches it there. Joins between streams of different types work (`logs.app l JOIN metrics.cpu m ON ...`).

OpenObserve adds `_timestamp` to the rows of any query that does not aggregate. The grid shows it only when the select list asks for it (`*`, or `_timestamp` named).

Several statements separated by `;` run in turn, and the grid shows the last one. OpenObserve SQL only reads: there is no `INSERT`, `UPDATE` or `DELETE`.

### The time range

Every search in OpenObserve covers a time range. The connection's **Time window** sets it, counted back from the moment the statement runs. A statement can name its own range in a comment line, which also holds for the statements after it in the same run:

```sql
-- time_range: 7d
SELECT service, COUNT(*) AS requests FROM logs.app_logs GROUP BY service;

-- time_range: all
SELECT COUNT(*) FROM logs.app_logs;

-- time_range: 2026-12-01 .. 2026-12-17T12:00:00Z
SELECT * FROM logs.app_logs WHERE level = 'error';
```

A range is a span (`15m`, `6h`, `7d`, `2w`, also written `last 7d`), `all`, or two dates and times joined by `..` or `to` (`2026-12-01`, `2026-12-01 08:00`, `2026-12-01T08:00:00+01:00`; without a zone, UTC).

### Requests

A statement whose first line is `GET`, `POST` or `DELETE` and a path is a request, with an optional JSON body on the lines after it. The path is relative to `/api/<org>` (a leading `/api/<org>` is taken off). Only these run:

```
GET /streams?type=logs                      the streams, with their record counts
GET /streams/app_logs/schema?type=logs      a stream's fields and types
POST /app_logs/_json                        records into a logs stream (created when new)
[{"level": "info", "message": "hello"}]
POST /ingest/metrics/_json                  metric points
[{"__name__": "cpu_usage", "__type__": "gauge", "host": "web-1", "value": 0.42}]
DELETE /streams/app_logs?type=logs          one stream named in full
```

A list or a wildcard is refused for writes, and so is everything else (alerts, dashboards, users, settings); use the OpenObserve UI or curl for those. OpenObserve takes records up to 5 hours old by default (`ZO_INGEST_ALLOWED_UPTO`).

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. The extension takes the wrapper off and makes `n` the search's row count, so an inner `ORDER BY` keeps its order and a request runs in a cell too.

### Stop

Stop drops the request, so the grid is free at once. OpenObserve's open source edition has no way to cancel a running search from outside (its query manager is in the enterprise edition), so the server finishes the search; set a **Query timeout** to have OpenObserve end long searches itself.

## Data tree

Three schemas, `logs`, `metrics` and `traces`, list the organization's streams of each type as tables (`GET /api/<org>/streams?type=<type>&fetchSchema=true`), with their fields and types. `_timestamp` is the one field every record has. OpenObserve keeps no keys.

## Known issues

- On OpenObserve 1.2.0 a join with an `ORDER BY` answers no rows (the API answers the same); the same join without `ORDER BY` works.

## Tests

```
npm test                                   # unit tests, against a stand-in for the API
npm run test:live -- openobserve           # from the repository root, against a real server
```

The live tests need `OPENOBSERVE_HOST` and `OPENOBSERVE_PASSWORD` (and `OPENOBSERVE_PORT`, `OPENOBSERVE_USER`, `OPENOBSERVE_ORG` when not 5080, `root@example.com` and `default`). They make their own streams and delete them at the end. Tested against OpenObserve 1.2.0 (the `openobserve/openobserve` Docker image).
