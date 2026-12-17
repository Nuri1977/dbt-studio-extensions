# Bundled packages

`datastore.js` is [`@google-cloud/datastore`](https://www.npmjs.com/package/@google-cloud/datastore) 11.4.2 (the official Cloud Datastore Node.js client: its generated v1 client only, not the package's own index) with google-gax, @grpc/grpc-js and google-auth-library, bundled into one CommonJS file by `../.build/build.mjs` so the extension installs without `npm install`. All of it is plain JavaScript; nothing native is bundled. The license notices the packages carry in their source are kept at the end of `datastore.js`.

Rebuild it from the versions pinned in `../.build/package.json` and `../.build/package-lock.json` with `npm run build:vendor`.

| Package | Version | License |
|---|---|---|
| @google-cloud/datastore | 11.4.2 | Apache-2.0 |
| @google-cloud/datastore-api | 0.5.1 | Apache-2.0 |
| google-gax | 6.18.1 | Apache-2.0 |
| @grpc/grpc-js | 1.14.7 | Apache-2.0 |
| @grpc/proto-loader | 0.8.1 | Apache-2.0 |
| google-auth-library | 11.4.1 | Apache-2.0 |
| gaxios | 8.4.0 | Apache-2.0 |
| gcp-metadata | 9.3.0 | Apache-2.0 |
| google-logging-utils | 2.4.0 | Apache-2.0 |
| proto3-json-serializer | 4.2.0 | Apache-2.0 |
| @opentelemetry/api | 1.10.0 | Apache-2.0 |
| long | 5.3.2 | Apache-2.0 |
| ecdsa-sig-formatter | 1.0.11 | Apache-2.0 |
| protobufjs | 7.6.6 | BSD-3-Clause |
| @protobufjs/aspromise | 1.1.2 | BSD-3-Clause |
| @protobufjs/base64 | 1.1.2 | BSD-3-Clause |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause |
| @protobufjs/eventemitter | 1.1.1 | BSD-3-Clause |
| @protobufjs/fetch | 1.1.1 | BSD-3-Clause |
| @protobufjs/float | 1.0.2 | BSD-3-Clause |
| @protobufjs/path | 1.1.2 | BSD-3-Clause |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause |
| @protobufjs/utf8 | 1.1.2 | BSD-3-Clause |
| buffer-equal-constant-time | 1.0.1 | BSD-3-Clause |
| @js-sdsl/ordered-map | 4.4.2 | MIT |
| agent-base | 7.1.4 | MIT |
| base64-js | 1.5.1 | MIT |
| bignumber.js | 9.3.1 | MIT |
| data-uri-to-buffer | 4.0.1 | MIT |
| debug | 4.4.3 | MIT |
| duplexify | 4.1.3 | MIT |
| end-of-stream | 1.4.5 | MIT |
| extend | 3.0.2 | MIT |
| fetch-blob | 3.2.0 | MIT |
| formdata-polyfill | 4.0.10 | MIT |
| https-proxy-agent | 7.0.6 | MIT |
| json-bigint | 1.0.0 | MIT |
| jwa | 2.0.1 | MIT |
| jws | 4.0.1 | MIT |
| lodash.camelcase | 4.3.0 | MIT |
| ms | 2.1.3 | MIT |
| node-domexception | 1.0.0 | MIT |
| node-fetch | 3.3.2 | MIT |
| object-hash | 3.0.0 | MIT |
| readable-stream | 3.6.2 | MIT |
| retry-request | 9.2.0 | MIT |
| safe-buffer | 5.2.1 | MIT |
| stream-shift | 1.0.3 | MIT |
| string_decoder | 1.4.0 | MIT |
| util-deprecate | 1.0.2 | MIT |
| web-streams-polyfill | 3.3.3 | MIT |
| inherits | 2.0.4 | ISC |
| once | 1.4.0 | ISC |
| wrappy | 1.0.2 | ISC |

Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0. BSD-3-Clause: https://opensource.org/license/bsd-3-clause. MIT: https://opensource.org/license/mit. ISC: https://opensource.org/license/isc-license-txt.
