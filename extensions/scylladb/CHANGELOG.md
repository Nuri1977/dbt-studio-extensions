# Changelog

## 0.1.0

- ScyllaDB connection: tile, form (contact points, port, local data center, keyspace with a "List keyspaces" picker, no sign-in or user name and password, TLS with an optional CA file or a trusted self-signed certificate, consistency level, Data tree filter, index views on or off), Test Connection, SQL Editor and Notebooks queries (CQL).
- Server info after Test Connection and on its own button: ScyllaDB version and build (`system.versions`), nodes and shards per node (`system.topology`, or `system.peers` and the shards seen in `system.clients` on older versions), tablets on or off (`system.config`), CQL and protocol versions. A Cassandra server is named as such.
- Data tree with tables, materialized views and columns (partition and clustering keys marked as the primary key), secondary indexes (global, local and on collections) shown on their columns, and the views behind them (`<index>_index`).
- Queries with the DataStax Node.js driver (`cassandra-driver` 4.10.0), bundled in `vendor/cassandra-driver.js` (the same file as the Apache Cassandra extension's). Rows are read a page at a time (up to 10,000). bigint and varint come back exact, decimal as text with its scale, dates and timestamps as text, collections, tuples and UDTs as JSON text. `DESCRIBE` runs on the server.
- Stop answers at once and reads no more pages (CQL has no way to cancel a request the server already has).
- Plain messages for a refused sign-in, a server that asks for one, a failed TLS handshake and nothing listening.
- No dbt profile: there is no maintained dbt adapter for ScyllaDB (`capabilities.dbt: false`).
- Rosetta CLI JDBC URL (`jdbc:cassandra://`, the Cassandra JDBC wrapper).
- Tested against ScyllaDB 6.2.3, without sign-in and with PasswordAuthenticator over TLS.
