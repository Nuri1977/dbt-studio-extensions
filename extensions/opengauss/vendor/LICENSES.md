# Bundled packages

`pg.js` is [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23.1 with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. The optional native binding (`pg-native`) and the Cloudflare socket (`pg-cloudflare`) are left out. While bundling, the build adds two small hooks (in pg-protocol's message parser and pg's client) that hand openGauss's own authentication requests to `opengauss-auth.js`; nothing else in the packages is changed. These are the packages installed with it; the license comments of the bundled code are kept in `pg.js`.

| Package | Version | License |
|---|---|---|
| pg | 8.23.1 | MIT |
| pg-connection-string | 2.14.1 | MIT |
| pg-int8 | 1.0.1 | ISC |
| pg-pool | 3.14.0 | MIT |
| pg-protocol | 1.16.1 | MIT |
| pg-types | 2.2.0 | MIT |
| pgpass | 1.0.5 | MIT |
| postgres-array | 2.0.0 | MIT |
| postgres-bytea | 1.0.1 | MIT |
| postgres-date | 1.0.7 | MIT |
| postgres-interval | 1.2.0 | MIT |
| split2 | 4.2.0 | ISC |
| xtend | 4.0.2 | MIT |

`opengauss-auth.js` is this extension's own code (MIT, as the extension): openGauss's SHA256, SM3 and MD5_SHA256 logins for the hooks above, written for this extension from the server's behaviour. It uses only Node's `crypto`.
