# Bundled packages

`neo4j-driver.js` is [`neo4j-driver`](https://www.npmjs.com/package/neo4j-driver) 6.3.2 (the official Neo4j JavaScript driver, which speaks Bolt to Memgraph) with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. It is the same build, byte for byte, as the one in the Neo4j extension (the banner at the top of the file names that extension). `buffer` and `string_decoder`, which the driver lists for browsers, are Node's own modules here and are not bundled.

| Package | Version | License |
|---|---|---|
| neo4j-driver | 6.3.2 | Apache-2.0 |
| neo4j-driver-core | 6.3.2 | Apache-2.0 |
| neo4j-driver-bolt-connection | 6.3.2 | Apache-2.0 |
| rxjs | 7.8.2 | Apache-2.0 |

All four are licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0). Copyright (c) "Neo4j" Neo4j Sweden AB [https://neo4j.com] for the three driver packages; Copyright (c) 2015-2018 Google, Inc., Netflix, Inc., Microsoft Corp. and contributors for rxjs.
