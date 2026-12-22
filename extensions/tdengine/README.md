# TDengine for Rosetta Studio

Adds **TDengine** 3.x as a database connection: TDengine OSS self-hosted or in Docker (the `tdengine/tdengine` image), or TDengine Cloud with its REST URL and token.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **TDengine** | `tdengine` | taosAdapter's REST API (`POST /rest/sql`), with Node's own `http` and `https` | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs TDengine SQL in the SQL Editor and Notebooks (with **Stop**), and shows its databases, super tables (with their tags) and tables in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.tdengine-<version>.zip` from this repository's `dist/` folder, and switch it on. Nothing else is installed: there is no driver and no native client library; the extension speaks HTTP to taosAdapter, the REST service that runs beside `taosd` (it is part of the server package and of the Docker image).
2. **Connections → Add**, pick TDengine, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `6041` | taosAdapter's REST port. Not the native port `6030`, which speaks TDengine's own binary protocol. |
| Use HTTPS / Trust the server certificate | Off | For taosAdapter behind TLS or TDengine Cloud. The second box accepts a certificate that is not checked (self-signed). |
| Sign-in | User and password | **User and password** (`root` / `taosdata` on a new server), sent as HTTP basic auth; or **Cloud token**, sent as `?token=` the way TDengine Cloud's REST URL carries it. |
| Database | empty | The database a query runs in (it goes in the request path, `/rest/sql/<database>`). **List databases** fills a picker from `information_schema.ins_databases` (the system databases left out). Empty: name tables as `database.table`, or start the run with `USE <database>;`. |
| Show subtables in the Data tree | Off | Also lists each super table's subtables (up to 1,000 per database). Off keeps the tree short: a meters super table often has thousands of subtables. |

The user name and the password or token go to Studio's keystore as on other connections; there is no dbt profile or `main.conf` that holds them.

## Writing queries

Queries are TDengine SQL, sent as typed:

```
SELECT ts, current, voltage, location FROM meters WHERE location = 'California.SanFrancisco' ORDER BY ts DESC
SELECT _wstart, AVG(current) AS avg_current, MAX(voltage) AS max_voltage FROM meters INTERVAL(5m) FILL(PREV)
SELECT tbname, LAST(ts) AS last_seen, LAST(current) AS current FROM meters PARTITION BY tbname
SELECT location, group_id, COUNT(*) AS readings FROM meters GROUP BY location, group_id
SHOW STABLES; DESCRIBE meters
USE demo; SELECT COUNT(*) FROM meters
```

- The REST API takes one statement per request, so several statements separated by `;` run one after another, and the last one's result is shown. `USE <database>;` is kept by the extension (REST has no session) and picks the database of the statements after it.
- Comments are `--`, `#` and `/* */`.
- A statement that writes (`INSERT`, `CREATE`, `DROP`...) answers TDengine's own row, `affected_rows`.
- A query that names no database and runs where none is set fails with TDengine's "Database not specified", with a hint to set one.

## Results

- Columns are the select list in order; a repeated name gets a suffix (`a_2`).
- Each column's type is TDengine's: `TIMESTAMP`, `INT`, `BIGINT`, `FLOAT`, `DOUBLE`, `BOOL`, `VARCHAR(64)`, `NCHAR(20)`, `VARBINARY(16)`, `JSON`... with the length on the types that have one.
- Timestamps are ISO text, as the REST API sends them in the server's time zone (`2026-12-17T08:00:00.000Z`).
- 64-bit integers (`BIGINT`, `BIGINT UNSIGNED`) are exact: a number when they fit JavaScript's safe range, text outside it (`9007199254740993`); the answer is read with a parser that keeps every digit.
- `VARBINARY` and `GEOMETRY` as the hex text the server sends; JSON tags as JSON text; NULL as an empty cell.
- At most 10,000 rows. A `SELECT` without a `LIMIT` of its own gets `LIMIT 10000` (Notebooks: the cell's row cap), so the server sends no more than the grid shows. Studio's notebook row-cap wrapper is taken off the cell first, so the inner `ORDER BY`, `INTERVAL`, `FILL` and `PARTITION BY` hold. No `LIMIT` is added to a `UNION` or where `PARTITION BY` would make it count per partition; the rows read are capped in any case.

## Stop

Every request carries a request id of its own (`?req_id=`), which TDengine shows as the `query_id` of `SHOW QUERIES`. **Stop** answers "Query cancelled" at once and drops the HTTP request (AbortController), then finds the query in `SHOW QUERIES` by that id and ends it with `KILL QUERY '<kill_id>'`. The rest of a batch does not run. The server stops a killed query at its next block of data; tested, a window join that runs for about 13 seconds left on its own was gone from `SHOW QUERIES` within 3 seconds of the kill.

## Data tree

- Every database the user can read is a schema (the first 50; the chosen database always), except `information_schema` and `performance_schema`.
- Each **super table** is a table: its columns, then its tags, from `DESCRIBE`. Tags are typed `VARCHAR(64) (tag)` and carry the column property `role: tag`.
- Each **normal table** is a table, with its columns from `DESCRIBE`.
- The first `TIMESTAMP` column (TDengine's time key) is the key column, with `role: timestamp`; other columns have `role: column`. A composite key's second column (noted `COMPOSITE KEY` by `DESCRIBE`, TDengine 3.3) is the key's second part.
- Subtables are left out unless **Show subtables** is on; then each one is listed as a view with its super table's columns and tags and the property `super_table`.
- The Data tree menu's statements (select rows, count rows, distinct values, count by value) are plain SQL that TDengine runs as written.

## dbt

No maintained dbt adapter for TDengine is published, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: this extension connects over REST only and does not give the Rosetta CLI a TDengine source.

## Public server

No free public TDengine server that needs no sign-up was found. TDengine Cloud asks for an account; with one, its REST URL and token work in this form (Use HTTPS, port 443, Cloud token).

## Tested

- 23 unit tests with a stand-in for taosAdapter (the request path, headers and authentication, Test Connection, typed rows with exact 64-bit integers, the JSON parser, the row cap and notebook wrapper, the statement splitter, `USE`, errors and their hints, Stop with `KILL QUERY` and before a batch's next statement, the Data tree with tags and subtables, the picker, and the real HTTP transport with Stop) and 4 for the form.
- Live, against TDengine 3.3.6.13 in Docker (`tdengine/tdengine`): 13 of 13 checks pass (the check database with a super table, two subtables and two 100,000-row tables, Test Connection, typed rows with a timestamp, an exact 64-bit integer and a NULL, a notebook cell, an error, the Data tree with tags, the time key and subtables, the database picker, `INTERVAL` and `PARTITION BY`, `USE` in a batch and a write, a wrong password, the Data tree menu's SQL, and Stop with `KILL QUERY` ending the server query).

## Logo

`assets/logo.svg` is a plain tile with the letters TD and a line, drawn for this extension. It is not TDengine's logo.

## Development

```
npm test                       # from this folder: node --test tests/*.test.js
npm run pack -- tdengine       # from the repository root: builds dist/rosetta-studio.tdengine-<version>.zip
```
