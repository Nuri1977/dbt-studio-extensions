# Bundled packages

`mongodb.js` is [`mongodb`](https://www.npmjs.com/package/mongodb) 6.22.0 (the official MongoDB Node.js driver) with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. The driver's optional add-ons (`kerberos`, `snappy`, `@mongodb-js/zstd`, `mongodb-client-encryption`, `@aws-sdk/credential-providers`, `gcp-metadata`, `socks`, `aws4`) are not bundled.

| Package | Version | License |
|---|---|---|
| mongodb | 6.22.0 | Apache-2.0 |
| bson | 6.10.4 | Apache-2.0 |
| mongodb-connection-string-url | 3.0.2 | Apache-2.0 |
| @mongodb-js/saslprep | 1.6.5 | MIT |
| sparse-bitfield | 3.0.3 | MIT |
| memory-pager | 1.5.0 | MIT |
| whatwg-url | 14.2.0 | MIT |
| tr46 | 5.1.1 | MIT |
| punycode | 2.3.1 | MIT |
| webidl-conversions | 7.0.0 | BSD-2-Clause |

`mongodb`, `bson` and `mongodb-connection-string-url` are licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).
