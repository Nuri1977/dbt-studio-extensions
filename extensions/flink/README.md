# Apache Flink for Rosetta Studio

Adds **Apache Flink SQL** as a database connection, through the **Flink SQL Gateway** (`bin/sql-gateway.sh`), Flink's REST endpoint for SQL clients.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Flink** | `flink` | The SQL Gateway REST API (v2 or later: Flink 1.17+), with Node's `http` and `https` | [`dbt-flink-adapter`](https://pypi.org/project/dbt-flink-adapter/) (`flink`), by GetInData | `jdbc:flink://host:8083/<catalog>/<database>` (Flink JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows catalogs, databases, tables, views and columns in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

Flink is a stream and batch processing engine, not a database. A Flink table is a definition in a catalog that points at a connector (files, Kafka, JDBC, `datagen`...). Every `SELECT` runs as a Flink job on the cluster.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.flink-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle.
2. Start the SQL Gateway next to your Flink cluster, listening on an address Studio can reach:
   `bin/sql-gateway.sh start -Dsql-gateway.endpoint.rest.address=0.0.0.0 -Drest.address=<jobmanager host>`
3. **Connections → Add**, pick Apache Flink, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `8083` | The SQL Gateway's REST port, not the web UI's (8081). |
| User / Password | empty | The gateway has no login. Only for a proxy in front of it that asks for Basic auth; kept in Studio's keystore. |
| Use HTTPS | Off | For a gateway behind a TLS proxy; **Trust the server certificate** for a self-signed one. |
| Catalog | `default_catalog` | **List catalogs** fills a picker. dbt's `database`. |
| Database | `default_database` | **List databases** fills a picker for the chosen catalog. dbt's `schema`. A new session runs `USE CATALOG` and `USE` with these. |
| Execution mode | Batch | **Batch**: queries run as bounded jobs and finish; `INSERT` waits for its job (`table.dml-sync`). **Streaming**: a query on an unbounded source is read up to the row limit or the time limit, then its job is cancelled. |
| Row limit | 1000 | The most rows a result shows; the job is cancelled once it is reached. |
| Streaming time limit | 30 s | Streaming only: how long a query is read. |
| Session init SQL | empty | Statements run on every new session, before `USE`: `CREATE CATALOG`, `CREATE DATABASE`, `CREATE TABLE`, `SET`. |

### Session init SQL: tables that are always there

Flink's default catalog (`default_catalog`, a `GenericInMemoryCatalog`) lives in memory, **one per session**: a table created in one session is gone in the next. The extension keeps one gateway session per connection, so what you create in the SQL Editor stays while Studio runs, but to have tables every time (and in the Data tree after a restart), put their DDL in **Session init SQL**. For example, a CSV folder as a table:

```sql
CREATE DATABASE IF NOT EXISTS demo;
CREATE TABLE IF NOT EXISTS demo.flights (
  id BIGINT, carrier STRING, flight_no INT, origin STRING, dest STRING,
  flight_date DATE, dep_delay INT, distance INT
) WITH ('connector' = 'filesystem', 'path' = 'file:///opt/flink/warehouse/demo/flights', 'format' = 'csv');
```

The path must be one that both the JobManager and the TaskManagers see (a shared volume, S3, HDFS). With a persistent catalog (Hive, JDBC, Paimon, Iceberg), the init SQL is only its `CREATE CATALOG`, and the connection's Catalog field names it.

A statement of the init SQL that fails is reported by **Test Connection** with its number.

## dbt

- `profiles.yml` is written from the connection: `type: flink`, `host`, `port`, `session_name` (`studio_<connection name>`), `database` (the catalog), `schema` (the database) and `threads: 1`. The adapter has no login and no HTTPS.
- **dbt-flink-adapter 1.3.11 pins dbt-core 1.3**, which runs on **Python 3.10 or older**. Give it a virtualenv of its own (`uv venv -p 3.10`, then `uv pip install dbt-flink-adapter`) and point Studio's dbt at that `dbt`.
- The adapter keeps its gateway session in `~/.dbt/flink-session.yml` (shared by every project; a session younger than 10 minutes is reused). `~/.dbt` must exist, or `dbt debug` fails with "No such file or directory".
- The adapter builds models and sources by bare name in its session's current catalog and database (`default_catalog.default_database`); the profile's `database` and `schema` are required but not used in names. Its session is not Studio's: tables it defines in the in-memory catalog do not show in Studio's Data tree. The files a filesystem model writes do, through a table in the session init SQL.
- Sources and models need `connector_properties` (see the adapter's README). A filesystem sink appends, so a `table` model that should be rebuilt on each run can write to a folder of its own, for example `'path': 'file:///warehouse/x/' ~ invocation_id`.
- dbt 1.3 takes global flags such as `--no-use-colors` only before the subcommand.

## Rosetta layers

The Rosetta CLI gets `jdbc:flink://<host>:<port>/<catalog>/<database>`. It needs Flink's JDBC driver (Maven `org.apache.flink:flink-sql-jdbc-driver-bundle`) in its drivers folder. Not tested.

## How queries run

- The gateway's newest REST API version of v2 or later is used (`GET /api_versions`). Each statement is `POST /sessions/:s/statements`, then the result pages are read with `rowFormat=JSON` until the end; every operation is closed on the gateway afterwards.
- Several statements in one run go one after another in the session; the last result is shown. `EXECUTE STATEMENT SET BEGIN ... END` is kept whole.
- BIGINT values beyond JavaScript's safe range and DECIMALs come back as text, exactly (DECIMAL keeps its scale); arrays, maps and rows as JSON text; binary as `x'..'`.
- Streaming results are changelogs (an aggregation sends `UPDATE_BEFORE` / `UPDATE_AFTER`); they are shown as the table they describe.
- **Stop** cancels the operation on the gateway (which cancels its Flink job) and drops the request.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order; `SHOW` and `DESCRIBE` cells are not wrapped.
- The Data tree lists every catalog (`SHOW CATALOGS`), its databases, tables and views (`SHOW TABLES FROM`) and their columns (`DESCRIBE`), in the connection's session. The connection's catalog shows databases by name, other catalogs as `catalog.database`. Before Flink 2.0 (`SHOW VIEWS FROM`), views are told apart only in the session's current database. A catalog that cannot be read is left out.
- The session is kept open with a heartbeat every minute, closed when the extension is switched off, and opened again (init SQL included) when the gateway has dropped it.

## Tested

- 34 unit tests with a stand-in for the gateway's REST API: sessions and init SQL, pages, exact numbers, changelogs, the row and time limits, statement sets, errors, the Data tree, the pickers, the dbt profile and Stop.
- Live, against Flink 1.20.6 in Docker (JobManager, TaskManager, SQL Gateway; the `flink` profile of `scripts/live/compose.yml`): 14 of 14 checks pass (Test Connection, typed rows with an exact 64-bit id and DECIMAL, a notebook cell, an error, the Data tree with a view, both pickers, Stop on a batch job, a streaming query at the row limit, a streaming aggregation at the time limit, a failing init statement, `dbt debug`).
- dbt-flink-adapter 1.3.11 (dbt-core 1.3.8, Python 3.10.20): `dbt debug`, `dbt run` (a view and a filesystem table) and `dbt test` (4 tests) pass.
- No free public Flink SQL Gateway was found; the hosted Flink services (Ververica Cloud, Confluent Cloud for Apache Flink, Amazon Managed Service for Apache Flink) need an account and do not expose the open source SQL Gateway.

## Logo

`assets/logo.svg` is a neutral tile drawn for this extension. It is not Apache Flink's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- flink             # from the repository root: builds dist/rosetta-studio.flink-<version>.zip
```

A dbt 1.3 wrapper for the live harness (which passes `--no-use-colors` after the subcommand):

```python
#!/usr/bin/env python3
import os, sys
dbt = '/path/to/venv/bin/dbt'
moved = [a for a in sys.argv[1:] if a in ('--no-use-colors', '--use-colors')]
os.execv(dbt, [dbt] + moved + [a for a in sys.argv[1:] if a not in moved])
```
