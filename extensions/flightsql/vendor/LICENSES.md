# Bundled packages

`flight.js` is [`@grpc/grpc-js`](https://www.npmjs.com/package/@grpc/grpc-js) 1.14.7 (gRPC for Node.js, by the gRPC authors) and [`apache-arrow`](https://www.npmjs.com/package/apache-arrow) 21.2.0 (the Apache Arrow JavaScript library, by the Apache Software Foundation), with their dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. Both are plain JavaScript: there are no native parts. The license comments of the bundled code are kept at the end of `flight.js`.

These are the packages in the bundle:

| Package | Version | License |
|---|---|---|
| @grpc/grpc-js | 1.14.7 | Apache-2.0 |
| @grpc/proto-loader | 0.8.1 | Apache-2.0 |
| @js-sdsl/ordered-map | 4.4.2 | MIT |
| @protobufjs/aspromise, base64, path, utf8 | 1.1.2 | BSD-3-Clause |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause |
| @protobufjs/eventemitter, fetch | 1.1.1 | BSD-3-Clause |
| @protobufjs/float | 1.0.2 | BSD-3-Clause |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause |
| apache-arrow | 21.2.0 | Apache-2.0 |
| flatbuffers | 25.9.23 | Apache-2.0 |
| lodash.camelcase | 4.3.0 | MIT |
| long | 5.3.2 | Apache-2.0 |
| protobufjs | 7.6.6 | BSD-3-Clause |
| tslib | 2.9.1 | 0BSD |

`@grpc/proto-loader` and `protobufjs` come in through `@grpc/grpc-js` (its channelz service); the extension itself writes and reads the few Flight SQL protobuf messages it needs in `../flight.js`, with field numbers from Apache Arrow's `Flight.proto` and `FlightSql.proto` (Apache-2.0).

apache-arrow's NOTICE: "Apache Arrow JavaScript, Copyright 2017-2025 The Apache Software Foundation. This product includes software developed at The Apache Software Foundation (http://www.apache.org/)." The Apache License 2.0 is at https://www.apache.org/licenses/LICENSE-2.0.
