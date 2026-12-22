# YDB for Rosetta Studio

Adds **YDB** ([ydb.tech](https://ydb.tech)), the open-source distributed SQL database, as a database connection: local-ydb in Docker, a self-managed YDB cluster, or a managed YDB service. Queries are written in YQL, YDB's SQL dialect.

| Tile | Type | Queries run through | dbt adapter (`type:`) | Rosetta JDBC |
|---|---|---|---|---|
| **YDB** | `ydb` | [`ydb-sdk`](https://www.npmjs.com/package/ydb-sdk) 5.11 (gRPC, Query Service), bundled | [`dbt-ydb`](https://pypi.org/project/dbt-ydb/) (`ydb`), maintained by the YDB team | `jdbc:ydb:grpc://host:2136/<database>` (YDB JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks (with **Stop**), shows its tables and views in the Data tree, writes the dbt project's `profiles.yml`, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.ydb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. For dbt projects: in **Settings → dbt Core**, install dbt Core on Python (the v1 engine), then the adapter `dbt-ydb`.
3. **Connections → Add**, pick YDB, fill in the form and press **Test Connection**.

For a local server: `docker run -d --name ydb-local -h localhost -p 2135:2135 -p 2136:2136 -p 8765:8765 -e GRPC_TLS_PORT=2135 -e GRPC_PORT=2136 -e MON_PORT=8765 ydbplatform/local-ydb:latest` (database `/local`, no sign-in, web UI on port 8765). On a machine without IPv6, local-ydb needs a changed configuration: see `scripts/live/README.md`.

## The form

| Field | Default | Notes |
|---|---|---|
| Endpoint host | `localhost` | Without `grpc://`. For local-ydb use `localhost`: its TLS certificate is for that name. |
| Port | `2136` | `2136` is plain gRPC, `2135` gRPC over TLS; the port follows the TLS switch while it is one of the two. |
| Use TLS (grpcs) | Off | |
| CA certificate file | empty | Shown with TLS. A PEM file for a server with its own CA (local-ydb: copy `/ydb_certs/ca.pem` out of the container). Empty: the system's CAs. |
| Database | `/local` | A path: `/local` for local-ydb, `/ru-central1/<cloud>/<database>` on Yandex Cloud, `/Root/<database>` on a self-managed cluster. |
| Sign in with | No sign-in | **User name and password** (YDB static credentials) or **Access token** (an IAM or OAuth token). |
| Folder for dbt models | empty | dbt's `schema`: a folder in the database such as `dbt` or `marts/sales` (empty: the database root). **List folders** fills a picker (hidden folders such as `.sys` left out). |
| Connect only to this endpoint | Off | Under **Advanced settings**. YDB tells clients the addresses of all its nodes; when those are not reachable from this computer (a container, port forwarding), this sends every request to the host and port of the form. |

The user name, password and token go to Studio's keystore and reach dbt and the Rosetta CLI as environment variables, never as text in `profiles.yml` or `main.conf`.

## dbt

- `profiles.yml` is written from the connection: `type: ydb`, `host`, `port`, `database`, `schema` (the folder), `secure` (TLS), `root_certificates_path` (the CA file, with TLS), then `username` and `password` as `env_var` references (the password with an empty default) or `token` as an `env_var` reference, and `threads: 4`. With no sign-in, none of them is written and dbt-ydb connects anonymously.
- `dbt-ydb` (0.0.18 tested with dbt-core 1.12.8) needs a `primary_key` on every table model, and `source()` needs a `schema` (the folder; `/` for the root).
- Some YDB servers (local-ydb 26.2 among them) refuse `CREATE TABLE ... AS SELECT` for row-oriented tables, which is how dbt-ydb builds a table model. Add `store_type='column'` to the model's config (a column-oriented table), as the tested project does.
- A dbt project that is cloned or imported with a `ydb` profile becomes a YDB connection.

## Rosetta layers

The Rosetta CLI gets `jdbc:ydb:grpc://<host>:<port><database>` (`grpcs://` with TLS; with a CA file, `?secureConnectionCertificate=file:<path>`). The user and password go to `main.conf` as `${db-user-<name>}` and `${db-password-<name>}`; an access token goes in the URL as `token=${db-token-<name>}`. It needs the YDB JDBC driver (Maven `tech.ydb.jdbc:ydb-jdbc-driver`, class `tech.ydb.jdbc.YdbDriver`) in its drivers folder.

## How queries run

- One driver per connection setting, with its own pool of sessions, reused between statements and closed after five minutes unused. Statements run through YDB's Query Service, so schema statements (`CREATE TABLE`, `DROP`), `UPSERT` and `SELECT` all work in the SQL Editor; several statements in one run show the last result.
- Values keep their YDB types: `Int64`, `Uint64` and `Decimal` come back as exact text (`9007199254740993`, `12.50`), `Date`, `Datetime` and `Timestamp` as ISO text in UTC, `Interval` as an ISO 8601 duration, `Uuid` as text, `String` as text or `0x…` hex when it is not UTF-8, and lists, structs, tuples and dicts as JSON. Column types show as YQL names (`Optional<Utf8>`, `Decimal(10,2)`).
- **Stop** cancels the request's context: ydb-sdk cancels the gRPC stream and YDB stops the query. The session it ran in is closed rather than reused; the driver and its other sessions stay open.
- Notebooks: Studio's row cap is put on the query's last statement, so an `ORDER BY` keeps its order and `PRAGMA`, `DECLARE` and `$name = …` lines before a `SELECT` still work. A query with its own `LIMIT` is left as it is.
- The Data tree walks the database's folders (hidden ones such as `.sys` left out) and shows row tables, column tables and views. A table's folder is its schema; tables at the root show under the database path. Columns and primary keys come from each table's description; a view's columns from an empty read. YDB has no foreign keys.
- Errors show YDB's own message (the wrapper messages left out, with the line and column of a syntax error); a closed port, an unknown host, an untrusted certificate, a wrong host name for the certificate and TLS on the plain port are explained in plain words.
- The AI agent is told about YQL: backtick paths, `PRAGMA TablePathPrefix`, the required primary key, `UPSERT`, no mixing of schema and data statements, strict types and `$` expressions.

## Tested

- 27 unit tests with a stand-in ydb-sdk, including the dbt profile, the JDBC URL, typed values, Stop, errors, the Data tree and the folder picker.
- `tests/live.js` (11 checks, including Stop and a view) passed against local-ydb 26.2.1.14 three ways: no sign-in on port 2136, user and password, and TLS on port 2135 with the container's CA file. `dbt debug` passed in each, and a small project (a column table with a join, and a view) passed `dbt run` and `dbt test` with dbt-ydb 0.0.18.
- The JDBC URL properties (`token`, `secureConnectionCertificate`) follow the YDB JDBC driver's documentation and were not run against the driver.

## Logo

`assets/logo.svg` is a plain database glyph drawn for this extension (a white cylinder outline on slate). It is not YDB's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/ydb.js from .build/package.json (needs npm)
npm run pack -- ydb               # from the repository root: builds dist/rosetta-studio.ydb-<version>.zip
```

`vendor/ydb.js` is `ydb-sdk` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
