# Bundled packages

`heavyai-thrift.js` holds the HeavyDB Thrift client and what it needs, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`:

| Package | Version | What is bundled | License |
|---|---|---|---|
| @heavyai/connector | 7.0.0 | only its `thrift/` folder: the HeavyDB service client and types that Apache Thrift generates from HeavyDB's Thrift IDL | Apache-2.0 |
| thrift | 0.23.0 | the Thrift types, the buffered transport and the JSON protocol of the Node library | Apache-2.0 |
| node-int64 | 0.4.0 | the 64-bit integer type the Thrift library uses | MIT |

The connector's own JavaScript (and the Apache Arrow and EventEmitter packages it uses) is not bundled: the extension sends the HTTP requests itself. `.build/thrift-shim.js` points the generated client's `require('thrift')` at the Thrift types alone, and the build swaps the Thrift library's deprecated `new Buffer(...)` calls for `Buffer.alloc` / `Buffer.from`. The copyright and license notices of the three packages are kept at the end of `heavyai-thrift.js`.

`@heavyai/connector` is Copyright 2020 HEAVY.AI, Inc., and Apache Thrift is Copyright The Apache Software Foundation; both are licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0). node-int64 is Copyright (c) 2014 Robert Kieffer, under the MIT License.
