# Changelog

## 0.1.0

- YDB connection (local-ydb in Docker, a self-managed cluster, or a managed YDB): tile, form (endpoint host, port, Use TLS with an optional CA certificate file, database path, sign-in: anonymous, user name and password, or access token; folder for dbt models with a "List folders" picker; "connect only to this endpoint" for Docker and port forwarding), test (`SELECT 1`), SQL Editor and Notebooks queries through the Query Service with Stop (the request is cancelled and its session closed), Data tree with row tables, column tables and views by folder, with primary keys.
- Typed results: Int64, Uint64 and Decimal as exact text, Date, Datetime and Timestamp as ISO text, Interval as an ISO 8601 duration, Uuid, bytes as hex when not UTF-8, containers as JSON.
- Queries through `ydb-sdk` 5.11.1, bundled in `vendor/ydb.js`.
- dbt support: `dbt-ydb` profiles (`type: ydb`), for the v1 (Python) engine.
- Rosetta CLI JDBC URL (`jdbc:ydb:grpc://` or `grpcs://`, YDB JDBC driver).
- Tested with 27 unit tests and live against local-ydb 26.2 (anonymous, user and password, and TLS), with `dbt debug`, `dbt run` and `dbt test` through dbt-ydb 0.0.18.
