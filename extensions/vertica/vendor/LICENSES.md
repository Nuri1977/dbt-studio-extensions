# Bundled packages

`vertica.js` is [`vertica-nodejs`](https://www.npmjs.com/package/vertica-nodejs) 1.1.4, Vertica's own Node.js driver, with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. These are the packages installed with it; the license comments of the bundled code are kept in `vertica.js`. vertica-nodejs and its `v-*` packages are licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0), copyright Micro Focus / OpenText; they are a fork of node-postgres (MIT).

| Package | Version | License |
|---|---|---|
| vertica-nodejs | 1.1.4 | Apache-2.0 |
| v-connection-string | 1.1.1 | Apache-2.0 |
| v-pool | 1.1.4 | Apache-2.0 |
| v-protocol | 1.1.1 | Apache-2.0 |
| buffer-writer | 2.0.0 | MIT |
| packet-reader | 1.0.0 | MIT |
| pg-int8 | 1.0.1 | ISC |
| pg-types | 2.2.0 | MIT |
| pgpass | 1.0.6 | MIT |
| postgres-array | 2.0.0 | MIT |
| postgres-bytea | 1.0.1 | MIT |
| postgres-date | 1.0.7 | MIT |
| postgres-interval | 1.2.0 | MIT |
| xtend | 4.0.2 | MIT |
| glob | 7.2.3 | ISC |
| minimatch | 3.1.5 | ISC |
| brace-expansion | 1.1.22 | MIT |
| balanced-match | 1.0.2 | MIT |
| concat-map | 0.0.1 | MIT |
| fs.realpath | 1.0.0 | ISC |
| inflight | 1.0.6 | ISC |
| inherits | 2.0.4 | ISC |
| once | 1.4.0 | ISC |
| path-is-absolute | 1.0.1 | MIT |
| wrappy | 1.0.2 | ISC |
