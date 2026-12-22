# Arc

Adds [Arc](https://github.com/Basekick-Labs/arc), Basekick Labs' open source time-series database (Parquet files queried with DuckDB), as a database connection in Rosetta Studio.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Arc** | `arc` | Arc's HTTP API, with Node's `http` and `https`: `POST /api/v1/query` (SQL), `/api/v1/databases` and the measurements' schemas | none | none |

- **Connect** to an Arc server (HTTP port 8000) with an API token (`Authorization: Bearer`), or with no sign-in when the server runs with auth disabled, over HTTP or HTTPS.
- **SQL Editor and Notebooks**: DuckDB SQL over Arc's measurements, with the column types of the result. **Stop** drops the running request at once. A script runs statement by statement (Arc takes one statement a request); the last result shows.
- **Data tree**: each database is a schema, each measurement a table, with its columns and types (Arc's registered schema, or `DESCRIBE` on older servers).
- No dbt profile and no Rosetta JDBC URL (see below).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The Arc server, without `http://`. |
| Port | `8000` | Arc's HTTP port. |
| Sign in with | API token | **API token**: the admin token Arc prints on its first start (or `ARC_AUTH_BOOTSTRAP_TOKEN`), or a token made in Arc. Kept in Studio's keystore (`db-token-<name>`). **No sign-in**: a server started with `[auth] enabled = false`. |
| Database | empty | Optional. Where a measurement named alone (`SELECT * FROM cpu`) is looked up, sent as the `x-arc-database` header; empty means Arc's `default` database. `database.measurement` names work either way. **List databases** fills a picker. The Data tree always shows every database the token may read. |
| Use HTTPS | off | With **Trust the server certificate** for a self-signed certificate. |

## Writing queries

```sql
-- Hourly summary of one measurement
SELECT device_id,
       time_bucket(INTERVAL '1 hour', time) AS hour,
       avg(temperature) AS avg_temp
FROM telemetry.sensor_readings
WHERE time > now() - INTERVAL '7 days'
GROUP BY ALL
ORDER BY hour;

SHOW DATABASES;
SHOW TABLES FROM telemetry;
```

- Every measurement has the column `time`; filtering on it lets Arc skip files.
- Arc's SQL API only reads: `INSERT`, `CREATE`, `COPY`, `ATTACH`, `SET`, `PRAGMA` and the like are refused by the server. Data is written with the line protocol or MessagePack, not with SQL.
- A query without its own `LIMIT` gets `LIMIT 10000`, so the grid shows at most 10,000 rows. Notebooks put their row cap on the query itself, so an `ORDER BY` keeps its order.
- Integers beyond 2^53 (9007199254740993) are shown as text, exact. `DATE` values show as the day. Lists, structs, maps and intervals come as JSON text, as Arc sends them.
- A measurement that does not exist answers no rows, not an error (Arc reads it as an empty set of files).

## Stop

Arc's open source server has no call that cancels a running query (query management is an Arc Enterprise feature). **Stop** drops the request, so Studio is free at once; the server finishes the query or ends it at its query timeout (`query.timeout`, 300 seconds by default).

## dbt

There is no dbt adapter for Arc (none on PyPI), so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta CLI

Arc has no JDBC driver of its own, so the extension gives the Rosetta CLI no JDBC URL.

## Install

**Settings → Extensions → Install from file**, pick `rosetta-studio.arc-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle.

## Tests

```
node --test tests/
```

Live tests (`tests/live.js`, run with `npm run test:live -- arc` at the repository root) need `ARC_HOST`, `ARC_PORT` and `ARC_TOKEN`. They write their check data with the line protocol into the database `studio_live` and delete it at the end.

Tested against Arc 26.09.4 (the `basekicklabs/arc` Docker image).
