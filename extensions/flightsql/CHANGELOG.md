# Changelog

## 0.1.0

- Arrow Flight SQL connection: tile, form (host, port 31337, TLS with "Skip certificate verification" and an optional CA certificate file, sign-in with a user name and password, a bearer token or none, an optional catalog and schema with "List catalogs" pickers; query timeout under Advanced settings), test, SQL Editor and Notebooks, Data tree. Tested with GizmoSQL (DuckDB).
- The extension's own Flight SQL client in plain JavaScript: gRPC with `@grpc/grpc-js` and Arrow IPC with `apache-arrow`, bundled into `vendor/flight.js` (`.build/` rebuilds it), and the few Flight SQL protobuf messages written by hand. No Java and no native parts.
- Statements: rows through `GetFlightInfo` and `DoGet` (every endpoint), changes through `DoPut` with the row count; several statements separated by `;` run in order on one session; Studio's notebook row cap becomes `LIMIT n` on the query; catalog and schema are sent as Flight SQL session options; signed-in sessions are reused for two minutes.
- Results: up to 10,000 rows; exact 64-bit integers and decimals as text, dates, times and timestamps with every fractional digit, intervals, `\x` hex for binary, JSON text for lists, structs and maps.
- Stop answers at once: `CancelFlightInfo` (or `CancelQuery`) for the running statement and the gRPC calls cut; an optional query timeout cancels long statements.
- Data tree: catalogs, schemas, tables and views with columns, types, nullability and primary keys from `GetCatalogs`, `GetTables` (with table schemas) and `GetPrimaryKeys`; system catalogs and schemas left out.
- dbt profile for `dbt-gizmosql` (GizmoSQL with DuckDB, user name and password sign-in). No Rosetta JDBC URL.
