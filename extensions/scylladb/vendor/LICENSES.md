# Bundled packages

`cassandra-driver.js` is [`cassandra-driver`](https://www.npmjs.com/package/cassandra-driver) 4.10.0 (the DataStax Node.js driver for Apache Cassandra) with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. It is the same file as `extensions/cassandra/vendor/cassandra-driver.js`: ScyllaDB speaks the same CQL native protocol. The license comments of the bundled code are kept at the end of `cassandra-driver.js`.

| Package | Version | License |
|---|---|---|
| cassandra-driver | 4.10.0 | Apache-2.0 |
| long | 5.2.5 | Apache-2.0 |
| adm-zip | 0.6.1 | MIT |

`cassandra-driver` and `long` are licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).
