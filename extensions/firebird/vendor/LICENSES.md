# Bundled packages

`node-firebird.js` is [`node-firebird`](https://www.npmjs.com/package/node-firebird) 2.28.0, a pure-JavaScript client for Firebird's wire protocol, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install` and needs no Firebird client library. node-firebird has no dependencies of its own.

| Package | Version | License | In the bundle |
|---|---|---|---|
| node-firebird | 2.28.0 | MPL-2.0 (Copyright Henri Gourvest and contributors) | yes, not minified |
| node-firebird-driver-native | - | - | no: node-firebird's optional native backend (libfbclient through N-API), loaded only with `native: true`, which the extension does not use |
| firebird-wasm | - | - | no: node-firebird's optional in-process WebAssembly engine, loaded only with `wasm: true`, which the extension does not use |

node-firebird is licensed under the Mozilla Public License 2.0; its full text is in `node-firebird.LICENSE.txt`. The bundle is node-firebird's own JavaScript (its `lib/` folder as published on npm), joined into one file and not minified or changed. Its source code form is available from https://github.com/hgourvest/node-firebird and in the npm package `node-firebird@2.28.0` (its `src/` folder holds the TypeScript sources). The rest of this extension is MIT-licensed and is not covered by the MPL.

`esbuild` 0.28.2 (MIT) only builds the file and is not part of it.
