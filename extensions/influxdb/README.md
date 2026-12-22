# InfluxDB for Rosetta Studio

Adds **InfluxDB** (a time-series database) as a connection to browse and query: InfluxDB 3 Core and Enterprise (such as the `influxdb:3-core` Docker image), and, through the v1 API, InfluxDB 1.x, 2.x, InfluxDB Cloud Serverless and Cloud Dedicated.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **InfluxDB** | `influxdb` | InfluxDB's HTTP API, with Node's `http` and `https`: `/api/v3/query_sql` and `/api/v3/query_influxql` (v3), or `/query` (v1) | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs SQL or InfluxQL in the SQL Editor and Notebooks (with **Stop**), and shows each database's measurements, with their tags, fields and time, in the Data tree. It only reads: there is no dbt profile and no Rosetta JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.influxdb-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle.
2. **Connections → Add**, pick InfluxDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| URL | `http://localhost:8181` | InfluxDB 3: port 8181. InfluxDB 1.x / 2.x: `http://host:8086`. Cloud: `https://<region>.<provider>.cloud2.influxdata.com`. Without a scheme, `http://` and port 8181 are assumed; an `https://` address without a port uses 443. A path after the host is kept (a server behind a reverse proxy). |
| API | InfluxDB 3 (v3) | **v3**: InfluxDB 3 Core and Enterprise, SQL and InfluxQL. **v1**: the v1 compatibility API (`/query`, InfluxQL only), for InfluxDB 1.x, 2.x and Cloud Serverless / Dedicated, whose SQL is reached only through Arrow Flight. InfluxDB 3 answers the v1 API too. |
| Query language | SQL | v3 only: SQL (Apache DataFusion) or InfluxQL. A run whose first line is `-- influxql` or `-- sql` uses that language instead. |
| Token | empty | v3: a database or admin token (`influxdb3 create token --admin`), sent as `Authorization: Bearer`. v1: an API token (2.x, Cloud), sent as `Authorization: Token`, or the password of the 1.x user below. Empty for a server without authorization. |
| User (InfluxDB 1.x) | empty | v1 only. With a user name, the user name and the Token go as Basic auth. |
| Database | empty | Every query runs in it. **List databases** fills a picker from `/api/v3/configure/database` (an admin token), else InfluxQL's `SHOW DATABASES`; `_internal`, `_monitoring` and `_tasks` are left out. InfluxDB 2.x / Cloud: the bucket's name through its DBRP mapping. |
| Skip TLS certificate verification | Off | Shown for an `https://` URL; for a server with a self-signed certificate. |

The token (and a v1 user name) also go to Studio's keystore (`db-token-<name>`, `db-user-<name>`), as on other connections.

## Writing queries

**SQL** (InfluxDB 3, the default): each measurement is a table with `time`, its tags and its fields.

```sql
SELECT date_bin(INTERVAL '5 minutes', time) AS bucket, host, avg(usage) AS usage
  FROM cpu
 WHERE time >= now() - INTERVAL '1 hour'
 GROUP BY 1, 2
 ORDER BY 1 DESC;
SHOW TABLES;
SHOW COLUMNS FROM cpu;
```

**InfluxQL** (set on the connection, with the v1 API, or by a first line `-- influxql`):

```sql
-- influxql
SELECT mean("usage") FROM "cpu" WHERE time > now() - 1h GROUP BY time(5m), "host" fill(null)
```

- Several statements separated by `;` run one after another; the last result is shown. (InfluxDB's APIs take one statement a request.)
- InfluxQL that writes or changes the server (`SELECT ... INTO`, `DROP`, `DELETE`, `CREATE`, `ALTER`, `GRANT`, `KILL`, ...) is not run: only `SELECT`, `SHOW` and `EXPLAIN`. InfluxDB 3's SQL only reads anyway.
- With the v1 API, SQL is refused with a message (InfluxDB 1.x / 2.x have none; Cloud's SQL is Flight only).

## Results

- **v3**: InfluxDB answers JSON lines (`format=jsonl`), which leave out nulls. Before a SQL query runs, DataFusion's `DESCRIBE <query>` (planning only) gives its columns and types, so a column that is null in every row, and every column of an empty answer, are still there; the types shown are Arrow's (`Int64`, `Float64`, `Utf8`, `Boolean`, `Timestamp(ns)`, tags as `Dictionary(Int32, Utf8)`). InfluxQL and `SHOW` answers take their columns from the rows, in the order the rows agree on, typed by their values.
- **v1**: each series becomes rows, with `measurement` (the series name), the series' tags, then its columns. A `SHOW` answered by one series (`SHOW DATABASES`, `SHOW MEASUREMENTS`) has no measurement column.
- Integers past 2^53 (`9007199254740993i`, unsigned integers) are shown as exact text; smaller ones as numbers. Times are ISO text as InfluxDB sent them (`2026-01-01T00:00:00` from v3, UTC; `2026-01-01T00:00:00Z` from v1).
- At most 100,000 rows: the v3 answer is read line by line and the request dropped past that.
- Notebooks: Studio's row cap (`SELECT * FROM (...) AS rs_result LIMIT n`) is taken off a SQL cell and put on the query itself (`... LIMIT n`), because InfluxDB 3 does not keep an `ORDER BY` through the derived table (checked live: the wrapped `ORDER BY time DESC` came back oldest first). A query with its own `LIMIT` / `OFFSET` keeps the wrapper, which DataFusion takes. An InfluxQL cell is unwrapped, a `SELECT` without `LIMIT`, `SLIMIT`, `OFFSET`, `SOFFSET` or `tz()` gets `LIMIT n`, and the rows are cut to `n`.
- **Stop** drops the HTTP request, and the grid answers "Query cancelled" at once. InfluxDB has no API to end a query, but it stops a query whose connection closes: checked live, the server's CPU use goes from about three cores to none within a second.

## Data tree

Each database (but the system ones) is a schema; its measurements are tables.

- **v3**: from `information_schema.columns` (`table_schema = 'iox'`) of each database. Each column carries its role in `columnProperties` (`role`: `tag`, `field` or `time`): tags are the `Dictionary(Int32, Utf8)` columns, `time` is the timestamp.
- **v1**: from `SHOW TAG KEYS` and `SHOW FIELD KEYS`: `time`, the tags (type `tag`), then the fields with their InfluxDB types (`float`, `integer`, `string`, `boolean`).
- When the token cannot list databases, only the connection's database is shown; another database the token cannot read is left out.

## dbt

There is no dbt adapter for InfluxDB, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: the Rosetta CLI does not list InfluxDB among its databases. (InfluxDB 3 can be reached with the Arrow Flight SQL JDBC driver, but that is not something Rosetta reads.)

## Tested

- 31 unit tests with a stand-in for the HTTP API (URL, sign-in headers, SQL with DESCRIBE, InfluxQL, the v1 API, big integers, nulls, the notebook cap, refused statements, Stop, the Data tree, the picker, errors, the form).
- Live, against InfluxDB 3 Core 3.12.3 (`influxdb:3-core` in Docker) with an admin token: 14 of 14 checks pass (written check data with an integer past 2^53, Test Connection, typed rows, a notebook cell with `ORDER BY ... DESC`, an error, the Data tree with tags, fields and time, the picker, an empty answer with its columns, InfluxQL by setting and by first line, refused writes, the v1 API on the same server's `/query`, a wrong token, and Stop on a long `range()` query with the server's CPU checked).
- Not tested against InfluxDB 1.x / 2.x servers or InfluxDB Cloud (which needs an account); their v1 API was exercised through InfluxDB 3's own `/query`. No free public InfluxDB server without sign-up was found.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not InfluxData's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- influxdb          # from the repository root: builds dist/rosetta-studio.influxdb-<version>.zip
```
