# Bundled packages

`ydb.js` is [`ydb-sdk`](https://www.npmjs.com/package/ydb-sdk) 5.11.1 (the YDB Node.js SDK, by the YDB team) with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. These are the packages installed with it (the bundle keeps the ones it uses); the license comments of the bundled code are kept at the end of `ydb.js`. The optional `@yandex-cloud/nodejs-sdk` (Yandex Cloud metadata and service-account sign-in) is not bundled.

| Package | Version | License |
|---|---|---|
| ydb-sdk | 5.11.1 | Apache-2.0 |
| ydb-sdk-proto | 1.2.6 | Apache-2.0 |
| @grpc/grpc-js | 1.14.7 | Apache-2.0 |
| @grpc/proto-loader | 0.8.1 | Apache-2.0 |
| @js-sdsl/ordered-map | 4.4.2 | MIT |
| @protobufjs/aspromise, base64, path, utf8 | 1.1.2 | BSD-3-Clause |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause |
| @protobufjs/eventemitter, fetch | 1.1.1 | BSD-3-Clause |
| @protobufjs/float | 1.0.2 | BSD-3-Clause |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause |
| @types/node | 26.6.12 | MIT |
| buffer-equal-constant-time | 1.0.1 | BSD-3-Clause |
| ecdsa-sig-formatter | 1.0.11 | Apache-2.0 |
| jsonwebtoken | 9.0.3 | MIT |
| jwa | 2.0.1 | MIT |
| jws | 4.0.1 | MIT |
| lodash | 4.18.1 | MIT |
| lodash.camelcase, lodash.includes | 4.3.0 | MIT |
| lodash.isboolean | 3.0.3 | MIT |
| lodash.isinteger | 4.0.4 | MIT |
| lodash.isnumber | 3.0.3 | MIT |
| lodash.isplainobject | 4.0.6 | MIT |
| lodash.isstring | 4.0.1 | MIT |
| lodash.once | 4.1.1 | MIT |
| long | 5.3.2 | Apache-2.0 |
| luxon | 3.7.2 | MIT |
| ms | 2.1.3 | MIT |
| protobufjs | 7.6.6 | BSD-3-Clause |
| reflect-metadata | 0.1.14 | Apache-2.0 |
| rxjs | 7.8.2 | Apache-2.0 |
| safe-buffer | 5.2.1 | MIT |
| semver | 7.8.6 | ISC |
| tslib | 2.9.1 | 0BSD |
| typed-emitter | 2.1.0 | MIT |
| undici-types | 8.9.0 | MIT |
| yargs | 17.7.3 | MIT |
| yargs-parser | 21.1.1 | ISC |
| cliui | 8.0.1 | ISC |
| get-caller-file | 2.0.5 | ISC |
| require-directory | 2.1.1 | MIT |
| y18n | 5.0.8 | ISC |
| ansi-regex | 5.0.1 | MIT |
| ansi-styles | 4.3.0 | MIT |
| color-convert | 2.0.1 | MIT |
| color-name | 1.1.4 | MIT |
| emoji-regex | 8.0.0 | MIT |
| escalade | 3.2.0 | MIT |
| is-fullwidth-code-point | 3.0.0 | MIT |
| string-width | 4.2.3 | MIT |
| strip-ansi | 6.0.1 | MIT |
| wrap-ansi | 7.0.0 | MIT |

`ydb-sdk` and `ydb-sdk-proto` declare their license as "Apache" in `package.json`; their `LICENSE` files are the Apache License 2.0.
