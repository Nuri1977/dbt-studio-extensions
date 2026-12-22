# Apache Cassandra

Adds [Apache Cassandra](https://cassandra.apache.org) as a database connection in Rosetta Studio. It speaks CQL over Cassandra's native protocol, so ScyllaDB and DataStax Enterprise clusters work too.

- **Connect** to one or more contact points on port 9042, in a local data center (`datacenter1` on a default install), with no sign-in or with a user name and password (`PasswordAuthenticator`), optionally over TLS. Pick a keyspace with **List keyspaces**.
- **SQL Editor and Notebooks**: write CQL. Scripts run statement by statement; the last result is shown, up to 10,000 rows. Stop stops reading rows at once (Cassandra cannot cancel a request already sent).
- **Data tree**: the tables and materialized views of every keyspace except the system ones (or of the keyspaces named under Advanced settings), with columns in Cassandra's order: partition key, clustering columns, then the rest. Key columns are shown as the primary key.
- **Rosetta CLI**: a JDBC URL for the Cassandra JDBC wrapper, `jdbc:cassandra://host:9042/keyspace?localdatacenter=datacenter1`.

## dbt

There is no maintained dbt adapter for Apache Cassandra (the `dbt-cassandra` package on PyPI is an empty placeholder), so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Notes

- A SELECT must filter on the whole partition key, or add `ALLOW FILTERING`. Notebooks put their row cap before `ALLOW FILTERING`.
- bigint values above 9007199254740991 and varint values are shown as exact text; decimal keeps its scale (`12.50`).
- The consistency level (LOCAL_ONE by default) is under Advanced settings.

## Install

**Settings → Extensions → Install from file**, pick `rosetta-studio.cassandra-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is bundled; nothing else is installed.

## Building the bundled driver

```
npm ci --prefix .build && node .build/build.mjs
```

## Tests

```
node --test tests/
```

Tested against Apache Cassandra 5.0.9 (the official Docker image), with and without `PasswordAuthenticator`.
