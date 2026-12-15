# Changelog

## 0.1.0

- Apache Cassandra connection: tile, form (contact points, port, local data center, keyspace with a "List keyspaces" picker, no sign-in or user name and password, TLS, consistency level, Data tree filter), test, SQL Editor and Notebooks queries (CQL), Data tree with tables, materialized views and columns, partition and clustering keys marked as the primary key.
- Queries with the DataStax Node.js driver (`cassandra-driver` 4.10.0), bundled in `vendor/cassandra-driver.js`. Rows are read a page at a time (up to 10,000). bigint and varint come back exact, decimal as text with its scale, dates and timestamps as text, collections, tuples and UDTs as JSON text.
- Stop answers at once and reads no more pages (Cassandra has no way to cancel a running request).
- Notebooks: CQL has no subqueries, so Studio's row cap is put on the query itself (before `ALLOW FILTERING`).
- No dbt profile: there is no maintained dbt adapter for Cassandra (`capabilities.dbt: false`).
- Rosetta CLI JDBC URL (`jdbc:cassandra://`, the Cassandra JDBC wrapper).
- Tested against Apache Cassandra 5.0.9, with and without PasswordAuthenticator.
