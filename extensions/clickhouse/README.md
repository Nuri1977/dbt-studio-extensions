# ClickHouse for Rosetta Studio

Adds **ClickHouse** as a database connection: ClickHouse Cloud, a self-managed server, the `clickhouse/clickhouse-server` Docker image, or the public playground at `play.clickhouse.com`. It started from the ClickHouse example in Rosetta Studio's extension guide (`docs/extensions/examples/clickhouse`).

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **ClickHouse** | `clickhouse` | ClickHouse's HTTP interface, with Node's own `http` and `https` (no driver to bundle) | [`dbt-clickhouse`](https://pypi.org/project/dbt-clickhouse/) (`clickhouse`), maintained by ClickHouse | `jdbc:clickhouse:http://host:8123/<database>` (ClickHouse JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views of every user database in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.clickhouse-<version>.zip` from this repository's `dist/` folder, and switch it on. Studio can now connect: it talks to ClickHouse over HTTP, nothing else is needed for the SQL Editor, Notebooks and the Data tree.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-clickhouse`.
3. **Connections → Add**, pick ClickHouse, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | ClickHouse Cloud: the service host from **Connect**. The playground: `play.clickhouse.com`. |
| Port | `8123` | The HTTP port: 8123, or 8443 with HTTPS (switching **Use HTTPS** moves between them). The playground and Cloud: 443 or 8443. |
| User / Password | `default` / empty | The playground: `explorer` with no password (read-only). |
| Use HTTPS (TLS) | Off | **Trust the server certificate** accepts a self-signed certificate without checking it. |
| Database | `default` | **List databases** fills a picker with the server's databases (system databases left out). dbt builds models in this database. |

The user name and password go to Studio's keystore, as with Studio's own connections, and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`. Saving the form also stores the database as `db-dbname-<name>` and `db-schema-<name>`.

## dbt

- `profiles.yml` is written from the connection:

  ```yaml
  type: clickhouse
  driver: http
  host: <host>
  port: 8123
  user: '{{ env_var("db-user-<name>") }}'
  password: '{{ env_var("db-password-<name>", "") }}'
  schema: default
  secure: false
  verify: true
  threads: 4
  ```

- The password reference has an empty default. Studio sets `db-password-<name>` before a dbt command only when a password is stored; without the default a user with no password would stop every dbt command with "Env var required but not provided".
- dbt-clickhouse talks to the same HTTP port as Studio (`driver: http`), so one port serves both. `verify: false` goes with **Trust the server certificate**.
- dbt commands work on the **v1** (Python) engine only; the v2 (Rust) engine has no ClickHouse adapter.
- A dbt project that is cloned or imported with a `clickhouse` profile becomes a ClickHouse connection; the password is asked for. A profile on the native ports (9000, 9440) is moved to the HTTP ports.

## Rosetta layers

The Rosetta CLI gets `jdbc:clickhouse:http(s)://<host>:<port>/<database>`, with the user and password as `${db-user-<name>}` and `${db-password-<name>}` in `main.conf`. With HTTPS it adds `?ssl=true&sslmode=strict` (`none` when the certificate is trusted without checking). It needs the ClickHouse JDBC driver (Maven `com.clickhouse:clickhouse-jdbc`) in its drivers folder.

## How queries run

- Every statement is an HTTP request to the server; statements of one run share a ClickHouse session, so a `SET` applies to the statements after it. The last result is shown.
- Results are read as `JSONCompactEachRowWithNamesAndTypes`. `Int64`, `UInt64`, `Int128`, `UInt256` and `Decimal` come back as text, not rounded. A read-only user (such as the playground's `explorer`) cannot change the settings that ask for this; the statement is sent again without them and large integers still keep the text the server sent.
- A statement with its own `FORMAT` clause shows the server's text in one cell.
- Repeated column names get `_2`, `_3`.
- **Stop** sends `KILL QUERY WHERE query_id = '<id>'` on a second request, then drops the first one.
- Notebooks cap a query with a wrapper (`SELECT * FROM (...) LIMIT n`) that loses an `ORDER BY` inside it. The extension puts the `LIMIT` on the query itself instead, so sorted results stay sorted.
- The Data tree reads `system.columns` and `system.tables` for every database except the system ones; tables (all engines) show as tables, views and materialized views as views, with the primary key columns.
- Errors drop the server's version text, and network errors say what to check (a closed port, plain HTTP on a TLS port, the native port 9000).

## Tested

Against ClickHouse 25.8 (`clickhouse/clickhouse-server`, Docker) with a user that has a password, from Node with the extension's own `main.js`:

- Test Connection; a wrong password (code 516) and a closed port come back as clear errors.
- Queries: `Int64` 9007199254740993 kept exact, `Decimal(18,2)`, `DateTime`, `Array(String)`, `Nullable`, `LowCardinality`, repeated column names, `CREATE TABLE`, `INSERT`, several statements sharing a `SET`, a `FORMAT CSV` statement, an unknown table error.
- The notebook wrapper with `ORDER BY`: the rows come back in order.
- **Stop** ends a running `sleepEachRow` query after 1.5 seconds; the server's query log shows it cancelled (code 394) and it is gone from `system.processes` within a second.
- Data tree: a MergeTree table with its primary key, and the table and view dbt built; the database picker.
- dbt 1.12.8 with `dbt-clickhouse` 1.10.4: `dbt debug` and `dbt run` (a table and a view model) from the `profiles.yml` the extension writes.
- 28 unit tests against a stand-in HTTP server, including the read-only fallback the playground needs.

Not tested yet: the public playground and ClickHouse Cloud (this test machine cannot reach outside hosts), the Rosetta CLI itself (only the JDBC URL's form was checked).

## Logo

`assets/logo.svg` is the ClickHouse mark as packaged by Simple Icons (CC0). It is ClickHouse's trademark and is used only to name the connection.

## Development

```
npm test                    # from this folder: node --test tests/*.test.js
npm run pack -- clickhouse # from the repository root: builds dist/rosetta-studio.clickhouse-<version>.zip
```

