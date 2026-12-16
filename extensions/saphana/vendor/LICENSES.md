# Bundled packages

`hdb.js` is [`hdb`](https://www.npmjs.com/package/hdb) 2.30.1, SAP's own pure-JavaScript driver for SAP HANA, with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. hdb is licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0), copyright SAP SE; the bundle's first line says so. These are the packages installed with it:

| Package | Version | License | In the bundle |
|---|---|---|---|
| hdb | 2.30.1 | Apache-2.0 | yes |
| iconv-lite | 0.7.0 | MIT (Copyright (c) 2011 Alexander Shtuchkin) | yes |
| safer-buffer | 2.1.2 | MIT (Copyright (c) 2018 Nikita Skovoroda) | yes |
| lz4-wasm-nodejs | 0.9.2 | MIT | no: hdb's optional network compression (WebAssembly) is left out, so hdb does not ask the server for compressed packets |

`esbuild` 0.28.2 (MIT) only builds the file and is not part of it.
