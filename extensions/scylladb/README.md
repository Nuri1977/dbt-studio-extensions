# ScyllaDB

Adds [ScyllaDB](https://www.scylladb.com) as a database connection in Rosetta DBT Studio: self-managed clusters, ScyllaDB Cloud or the Docker image. It speaks **CQL** (ScyllaDB's own query language, the Cassandra Query Language) over the native protocol, with the DataStax Node.js driver bundled in the extension.

- **Connect** to one or more contact points on port 9042 (9142 with TLS), in a local data center (`datacenter1` on a default install), with no sign-in or with a user name and password (`PasswordAuthenticator`). TLS is optional: check the server certificate against the system CAs or a CA file you name, or trust a self-signed one. Pick a keyspace with **List keyspaces**.
- **Server info**: Test Connection, and the **Server info** button, show what the cluster is: the ScyllaDB version and build (`system.versions`), the nodes and their shards (`system.topology`, ScyllaDB 6 and later; older versions show the nodes from `system.peers` and the shards this connection landed on, from `system.clients`), whether tablets are on (`system.config`), and the CQL and protocol versions.
- **SQL Editor and Notebooks**: write CQL. Scripts run statement by statement; the last result is shown, up to 10,000 rows. `DESCRIBE KEYSPACE k` and `DESCRIBE TABLE t` run on the server and come back as rows.
- **Data tree**: the tables and materialized views of every keyspace except the system ones (or of the keyspaces named under Advanced settings), with columns in CQL's order: partition key, clustering columns, then the rest; key columns are shown as the primary key. **Secondary indexes** are shown on their column (`text · index flights_by_carrier`, `text · local index flights_local_dest`, `map<text, int> · index tags_keys (keys)`), and the view ScyllaDB keeps for each index (`<index>_index`) is listed with the views; Advanced settings can hide those.
- **Stop**: answers at once and reads no more pages. CQL has no way to cancel a request the server already has, so a statement already sent runs to its end (or its server-side timeout) on the cluster.
- **Rosetta CLI**: a JDBC URL for the Cassandra JDBC wrapper, which works with ScyllaDB: `jdbc:cassandra://host:9042/keyspace?localdatacenter=datacenter1`.

## dbt

There is no maintained dbt adapter for ScyllaDB, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Notes

- A SELECT must filter on the whole partition key, use a secondary index, or add `ALLOW FILTERING`. Notebooks put their row cap before `ALLOW FILTERING`.
- bigint values above 9007199254740991 and varint values are shown as exact text; decimal keeps its scale (`12.50`).
- The consistency level (LOCAL_ONE by default) is under Advanced settings.
- The bundled driver is not shard-aware: it opens its connections on the CQL port and ScyllaDB places each on a shard. That is fine for the editor, notebooks and the Data tree.
- A CA certificate file is read on the computer that runs Studio.

## Install

**Settings → Extensions → Install from file**, pick `dbt-studio.scylladb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is bundled; nothing else is installed.

## Building the bundled driver

`vendor/cassandra-driver.js` is the same file as in the Apache Cassandra extension (see `vendor/LICENSES.md`):

```
npm ci --prefix .build && node .build/build.mjs
```

## Tests

```
npm test                      # unit tests, no database
node --test tests/live.js     # live tests, with SCYLLADB_HOST (and SCYLLADB_PORT) set
```

Tested against ScyllaDB 6.2.3 (the `scylladb/scylla:6.2` Docker image, one node, one shard, developer mode): without sign-in, and with `PasswordAuthenticator` over TLS (self-signed certificate, checked with a CA file and with "trust"). No public ScyllaDB server that needs no sign-up was found; ScyllaDB Cloud needs an account.
