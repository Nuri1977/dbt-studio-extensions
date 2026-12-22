# Arrow Flight SQL for Rosetta Studio

Adds servers that speak **Apache Arrow Flight SQL** (SQL over gRPC, with results as Arrow record batches) as a database connection. It is tested with **GizmoSQL** (DuckDB behind Flight SQL), and works the same way with other Flight SQL servers for queries and the Data tree.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Arrow Flight SQL** | `flightsql` | the extension's own Flight SQL client: `@grpc/grpc-js` and `apache-arrow`, plain JavaScript, bundled | `dbt-gizmosql` (GizmoSQL with DuckDB) | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs SQL in the SQL Editor and Notebooks (with **Stop**), shows catalogs' schemas, tables, views and columns with primary keys in the Data tree, and writes `profiles.yml` for dbt projects.

## How it talks to the server

Nothing is installed besides the extension: no Java, no driver, no native parts. `flight.js` is a small Flight SQL client:

- gRPC calls to `arrow.flight.protocol.FlightService` with `@grpc/grpc-js` (HTTP/2 over Node's own `http2` and `tls`);
- the handful of Flight and Flight SQL protobuf messages it needs, written and read by a few lines of code (field numbers from Arrow's `Flight.proto` and `FlightSql.proto`), so no `.proto` files are loaded;
- Arrow IPC record batches turned into rows with `apache-arrow`.

`vendor/flight.js` is the bundle of the two packages (about 760 KB, see `vendor/LICENSES.md`); `.build/` rebuilds it.

A statement that answers rows runs as Flight SQL says: `GetFlightInfo(CommandStatementQuery)`, then `DoGet` for each endpoint. DDL and `INSERT`, `UPDATE`, `DELETE`, `SET` run as `DoPut(CommandStatementUpdate)`, which answers the number of rows changed; a server without that runs them as queries.

The Arrow Flight SQL JDBC driver was the other way: it is a 45 MB jar that carries native TLS libraries for five platforms and needs a Java runtime with extra `--add-opens` flags. The JavaScript client is a fraction of the size and runs inside Studio.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.flightsql-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. **Connections → Add**, pick Arrow Flight SQL, fill in the form and press **Test Connection**.

## A GizmoSQL server

```
docker run -d --name gizmosql -p 31337:31337 \
  -e TLS_ENABLED=0 -e GIZMOSQL_USERNAME=gizmosql_username -e GIZMOSQL_PASSWORD=<a password> \
  -e DATABASE_FILENAME=data/demo.duckdb gizmodata/gizmosql:latest
```

`TLS_ENABLED=1` makes it generate a certificate signed by its own CA (`/opt/gizmosql/tls/root-ca.pem` in the container): give that file as the CA certificate file, or tick **Skip certificate verification** for a test server. GizmoSQL is Apache-2.0; its image needs no licence key or account.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `31337` | The gRPC endpoint, without `grpc://`. 31337 is GizmoSQL's port; other servers have their own (Dremio uses 32010). |
| Use TLS | Off | `grpc+tls`. With it: **Skip certificate verification** (self-signed test servers only) and an optional **CA certificate file** (PEM); without a file, the system's trusted CAs. |
| Sign-in | User name and password | **User name and password**: Flight's basic sign-in, a `Handshake` exchanging them for a bearer token that later calls carry. **Bearer token**: a token you have (a JWT, a personal access token), sent as `authorization: Bearer ...`. **No sign-in**. The user, password and token are stored in Studio's keystore. |
| Catalog | empty | Optional. Sent to the server as a Flight SQL session option (`SetSessionOptions`), so unqualified names resolve there, and the catalog the Data tree shows. **List catalogs** fills pickers for the catalog and the schema (system catalogs and schemas left out). |
| Schema | empty | Optional. Also a session option: unqualified table names look here first. dbt builds models here. |
| Advanced: Query timeout (seconds) | empty | Optional. A gRPC deadline on each call: a statement that runs longer is cancelled. |

A server that has no session options (or not these two) still works: then the catalog only chooses what the Data tree shows. A catalog or schema the server refuses is an error at Test Connection.

## Writing queries

The SQL is that of the engine behind the server: **DuckDB SQL** for GizmoSQL (`catalog.schema.table`, `LIMIT`, `QUALIFY`, `GROUP BY ALL`, `read_parquet()`, `SUMMARIZE t`, `DESCRIBE t`, `SHOW TABLES`).

- Several statements separated by `;` run in order on one session (strings, quoted names, `$$` strings and comments respected), and the last one's rows or row count are shown.
- Studio's notebook row cap goes on the query itself as `LIMIT n` (so an `ORDER BY` holds), or stays a wrapper when the query has its own `LIMIT`; a cell that is not a `SELECT` runs as it is.
- Signed-in sessions are kept for two minutes after their last use and reused, one statement at a time each: temporary tables and `SET` carry over between runs while the session lives. A second run at the same time gets a second session.

## Results

- Up to 10,000 rows (record batches are read until the cap is passed, then the stream is cut).
- 64-bit integers outside JavaScript's safe range and all decimals as exact text; dates as `YYYY-MM-DD`; times and timestamps as text with every digit of their micro- or nanoseconds (a `Z` when the column has a time zone); intervals as text such as `1 year 2 months 3 days 04:05:06.5`; binary as `\x` hex; lists, structs and maps as JSON text.
- The column type shown is the Arrow type (`INT64`, `DECIMAL(10,2)`, `TIMESTAMP(us)`).

## Stop

Stop answers at once. It sends Flight SQL's `CancelFlightInfo` for the running statement (and the older `CancelQuery` where that is missing) and cuts the gRPC calls; GizmoSQL stops the DuckDB query when its stream is cancelled. The session is not reused after a Stop.

## Data tree

From Flight SQL's own metadata calls: `GetCatalogs`, `GetTables` with each table's Arrow schema (column names, types, nullability; the server's SQL type name, precision, scale and auto-increment from the Flight SQL column metadata where it gives them), and `GetPrimaryKeys` for up to 300 tables. Without a catalog in the form, every catalog but the server's system ones is shown, and with more than one, schemas are shown as `catalog.schema`. GizmoSQL's `system`, `temp` and `_gizmosql_system` catalogs and `information_schema` and `pg_catalog` schemas are left out.

## dbt

dbt projects use **[dbt-gizmosql](https://pypi.org/project/dbt-gizmosql/)** (adapter type `gizmosql`, by GizmoData, Apache-2.0; 1.12.7 works with dbt Core 1.12). Install it in **Settings → dbt™ Core**. The profile Studio writes:

```yaml
type: gizmosql
host: localhost
port: 31337
use_encryption: false          # the form's TLS
tls_skip_verify: false
username: "{{ env_var('db-user-<connection>') }}"
password: "{{ env_var('db-password-<connection>', '') }}"
database: tpch                 # the form's catalog, when set
schema: main                   # the form's schema, when set
threads: 4
```

The adapter signs in with a user name and password only and works with GizmoSQL servers that run DuckDB; other Flight SQL servers, and token sign-in, work in the SQL Editor, Notebooks and the Data tree but not for dbt. Without a catalog or schema it asks the server for its current ones. The adapter runs on dbt on Python; the Rust engine has no built-in GizmoSQL adapter.

## Rosetta

No JDBC URL is offered to the Rosetta CLI.

## Public server

There is no public Flight SQL server to try without signing up; use the Docker command above, or `scripts/live/compose.yml` (profile `flightsql`).

## Tested

- 50 unit tests: the protobuf writer and reader, Flight SQL commands and FlightInfo, Arrow IPC framing, every value conversion (from Arrow files written by `tests/fixtures/make-fixtures.py`), the gRPC client against a stand-in server on `node:http2` (basic sign-in and bearer token, a bad password, several endpoints, the row cap, a statement without endpoints, `DoPut` updates, both cancel actions, a cut stream, a server that is not there), and the main half with a stand-in client (the dbt profile both ways, settings, the statement splitter, which statements answer rows, the notebook row cap, session options, the session pool, retries, Stop, error hints, the Data tree with and without a catalog, the pickers), and 5 for the form.
- Live, against **GizmoSQL 1.42.3 with DuckDB 1.5.6** (Arrow 26): 19 of 19 checks pass (check data, Test Connection, typed rows with an exact 64-bit id and microseconds, a notebook cell, an error, the Data tree, both pickers, lists, blobs and `HUGEINT`, several statements and row counts, a temporary table across statements, the 10,000-row cap, keys and the view in the Data tree, Stop, the query timeout, a bearer token, a wrong password, catalog, port and TLS setting, TLS with an untrusted certificate, Skip certificate verification and a CA file, `dbt debug` and `dbt run` with dbt-gizmosql 1.12.7 on dbt Core 1.12.8).

## Logo

`assets/logo.svg` is a plain tile with an arrow and the letters SQL, drawn for this extension. It is not the logo of Apache Arrow or of any server.

## Rebuilding the bundle

```
npm ci --prefix .build && node .build/build.mjs   # writes vendor/flight.js from the versions pinned in .build/package.json
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- flightsql         # from the repository root: builds dist/rosetta-studio.flightsql-<version>.zip
```

## License

The extension is MIT. The bundled packages keep their own licenses (Apache-2.0, MIT, BSD-3-Clause, 0BSD; `vendor/LICENSES.md`).
