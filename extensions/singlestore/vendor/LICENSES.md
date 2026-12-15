# Bundled packages

`mysql2.js` is [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27.0 with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. These are the packages installed with it (the bundle keeps the ones it uses); the license comments of the bundled code are kept at the end of `mysql2.js`.

| Package | Version | License |
|---|---|---|
| mysql2 | 3.27.0 | MIT |
| aws-ssl-profiles | 1.1.2 | MIT |
| generate-function | 2.3.1 | MIT |
| iconv-lite | 0.7.3 | MIT |
| is-property | 1.0.2 | MIT |
| long | 5.3.2 | Apache-2.0 |
| lru.min | 1.1.5 | MIT |
| safer-buffer | 2.1.2 | MIT |
| sql-escaper | 1.10.5 | MIT |
