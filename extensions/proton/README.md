# Timeplus Proton for Rosetta Studio

Adds **Timeplus Proton** (an open source streaming SQL engine built on ClickHouse) as a database connection: the `timeplus/proton` Docker image, the single binary, or a self-managed server. It started from this registry's ClickHouse extension.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **Timeplus Proton** | `proton` | Proton's HTTP port for historical queries (8123), with Node's own `http` and `https` (no driver to bundle) | [`dbt-timeplus`](https://pypi.org/project/dbt-timeplus/) (`timeplus`), maintained by Timeplus | `jdbc:proton://host:8123/<database>` (Timeplus Proton JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows the streams and views of every user database in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Streams, and queries that return

A Proton stream is unbounded. On the native port 8463 and the REST API port 3218, `SELECT * FROM stream` is a streaming query: it waits for new events and never ends by itself. Studio therefore uses port **8123**, where a SELECT on a stream reads the rows that are stored and returns, the same as `SELECT * FROM table(stream)`.

A query that asks for streaming on purpose (`SETTINGS query_mode='streaming'`, or `SET query_mode='streaming'` earlier in the run) runs for the **streaming query window** (10 seconds by default), and Studio then shows the rows that arrived in that time (`max_execution_time` with `timeout_overflow_mode = 'break'`). A window of 0 lets it run until **Stop**.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.proton-<version>.zip` from this repository's `dist/` folder, and switch it on. Nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-timeplus`. Copy the two macros in `dbt-macros/` into the project's `macros/` folder (see dbt below).
3. **Connections → Add**, pick Timeplus Proton, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | |
| Port | `8123` | The HTTP port for historical queries. 3218 (REST API), 8463 and 7587 (native) are refused with a hint. |
| dbt port | `7587` | The native port dbt-timeplus uses. On 7587 queries read stored data and return; on 8463 a dbt test on a stream never ends. |
| User / Password | `default` / empty | The image's `default` user may only use the `default` database. Make a user with more grants (see Local server below). |
| Use HTTPS (TLS) | Off | **Trust the server certificate** accepts a self-signed certificate without checking it. |
| Database | `default` | **List databases** fills a picker (`system`, `information_schema` and Timeplus's own `neutron` left out). dbt builds models here. |
| Streaming query window (seconds) | `10` | How long a streaming query runs before its rows are shown. 0: until Stop. |

The user name and password go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: timeplus
  host: <host>
  port: 7587
  user: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  schema: <database>
  secure: false
  verify: false
  threads: 4
  ```

- dbt-timeplus 1.10.2 (dbt-core 1.10.13) has two bugs on Proton 3. `dbt-macros/` has a fix for each; copy both files into the project's `macros/` folder:
  - `timeplus_test_result.sql`: every `dbt test` stops with `'str' object has no attribute 'to_dict'`, because the adapter answers each statement with the text `OK` where dbt-core expects an AdapterResponse. The macro stores a real response. It also runs the test query with `query_mode='table'`, so a test on a stream returns on any native port. `--store-failures` is not supported with it.
  - `timeplus_create_table_as.sql`: a `table` model fails with `Number of columns doesn't match`, because the adapter inserts without a column list and every stream has the hidden column `_tp_time`. The macro names the columns.
- Give a `table` model an `order_by` (`{{ config(materialized='table', order_by='carrier') }}`); without it the adapter orders by a column `id`.
- In models, read a stream as `table({{ source('demo', 'flights') }})`. On port 8463 a plain `FROM stream` inside `insert into ... select` is a streaming insert that never ends.
- A dbt project that is cloned or imported with a `timeplus` profile becomes a Proton connection; its port becomes the dbt port, the HTTP port is 8123, and the password is asked for.

## Rosetta layers

The Rosetta CLI gets `jdbc:proton://<host>:<port>/<database>` on the HTTP port (with HTTPS, `?ssl=true&sslmode=strict`, or `none` when the certificate is trusted without checking), with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. It needs the Timeplus Proton JDBC driver (Maven `com.timeplus:proton-jdbc`) in its drivers folder. Not tested with the Rosetta CLI itself.

## How queries run

- Every statement is an HTTP request with basic auth. (Proton ignores ClickHouse's `X-ClickHouse-User` header and would run the query as `default`.) Statements of one run share a session, so a `SET` applies to the statements after it. The last result is shown.
- `int64`, `uint64`, `int128` and `decimal` come back as text, not rounded. A read-only user cannot change the settings that ask for this; the statement is sent again without them, and large integers keep the text the server sent.
- A statement with its own `FORMAT` clause shows the server's text in one cell. Repeated column names get `_2`, `_3`.
- **Stop** sends `KILL QUERY WHERE query_id = '<id>'` on a second request, then drops the first one. Dropping the request alone is not enough: Proton keeps a streaming query running after its client has gone.
- A streaming query cut off by its window ends mid-answer (Proton does not close the JSON); the rows that did arrive are kept.
- Notebooks: Studio's row cap is put on the query itself, so an `ORDER BY` keeps its order. In front of an `EMIT` or `SETTINGS` clause, where Proton wants it.
- The Data tree reads `system.columns` and `system.tables`: streams, external streams and random streams show as tables, views and materialized views as views. `_tp_time` (the event time, the sort key) is shown; the internal `_tp_sn` is left out.
- Errors drop the server's version text; a missing grant of the `default` user says what to do.

## Local server

```sh
docker run -d --name proton -p 8123:8123 -p 7587:7587 timeplus/proton:latest
docker exec proton proton-client --user proton --password 'proton@t+' --multiquery \
  -q "CREATE USER studio IDENTIFIED WITH sha256_password BY 'studio_test' HOST ANY; GRANT ALL ON *.* TO studio WITH GRANT OPTION"
```

`proton` is the image's built-in admin, who may sign in only from inside the container. Two server settings matter on a small test machine (the repository's `scripts/live/compose.yml` sets both): Proton preallocates a 2 GB log segment for every stream, its own system streams included (about 17 GB on a new server), and it stops all inserts when its disk is more than 90% full (`max_local_disk_usage_ratio`).

## Tested

Against Proton 3.0.34-rc.0 (`timeplus/proton:latest`, Docker):

- 31 unit tests against a stand-in HTTP server, including the streaming window, the repair of a cut-off answer, Stop and the read-only fallback.
- Live: 10 of 10 checks pass (check data, Test Connection, typed rows with a 64-bit id kept exact, a notebook cell, an error, the Data tree, the database picker, a streaming query returning after its window, Stop leaving nothing in `system.processes`, `dbt debug`).
- dbt-timeplus 1.10.2 with dbt-core 1.10.13, from the `profiles.yml` the extension writes: `dbt debug`, `dbt run` (a view and a table) and `dbt test` (3 tests) pass, with the two macros in `dbt-macros/`.
- No free public Proton server was found that works without signing up (Timeplus Cloud needs an account).

## Logo

`assets/logo.svg` is a plain tile drawn for this extension. It is not Timeplus's logo.

## Development

```
npm test                  # from this folder: node --test tests/*.test.js
npm run pack -- proton    # from the repository root: builds dist/rosetta-studio.proton-<version>.zip
```
