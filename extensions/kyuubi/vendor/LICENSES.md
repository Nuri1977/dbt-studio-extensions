# Bundled packages

`hive-driver.js` is [`hive-driver`](https://www.npmjs.com/package/hive-driver) 1.0.1 (a HiveServer2 client over Thrift) with its dependencies, bundled into one file by the Spark extension's `extensions/spark/.build/build.mjs` (this is a copy of that bundle, unchanged) so the extension installs without `npm install`. These are the packages installed with it (the bundle keeps the ones it uses; `kerberos` is not bundled); the license comments of the bundled code are kept at the end of `hive-driver.js`.

| Package | Version | License |
|---|---|---|
| hive-driver | 1.0.1 | MIT |
| thrift | 0.23.0 | Apache-2.0 |
| node-int64 | 0.4.0 | MIT |
| q | 1.5.1 | MIT |
| isomorphic-ws | 4.0.1 | MIT |
| ws | 5.2.9 | MIT |
| async-limiter | 1.0.1 | MIT |
| browser-or-node | 1.3.0 | MIT |
| uuid | 13.0.2 | MIT |

`thrift` is licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0); its notice is kept in the bundle.
