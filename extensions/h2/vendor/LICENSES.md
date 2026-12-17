# Bundled packages

`pg.js` is [`pg`](https://www.npmjs.com/package/pg) (node-postgres) 8.23.1 with its dependencies, bundled into one file. It is the same file as the CedarDB extension's `vendor/pg.js` (its first line still names that extension); `../.build/build.mjs` rebuilds it from the pinned versions so the extension installs without `npm install`. The optional native binding (`pg-native`) and the Cloudflare socket (`pg-cloudflare`) are left out. These are the packages installed with it; the license comments of the bundled code are kept in `pg.js`.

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
