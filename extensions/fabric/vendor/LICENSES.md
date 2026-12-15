# Bundled packages

`mssql.js` is [`mssql`](https://www.npmjs.com/package/mssql) 12.8.4, [`@azure/identity`](https://www.npmjs.com/package/@azure/identity) 4.14.1 and [`@azure/msal-node`](https://www.npmjs.com/package/@azure/msal-node) 7.2.4 with their dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. These are the packages installed with them (the bundle keeps the ones it uses); the license comments of the bundled code are kept at the end of `mssql.js`.

| Package | Version | License |
|---|---|---|
| @azure-rest/core-client | 2.9.0 | MIT |
| @azure/abort-controller | 2.2.0 | MIT |
| @azure/core-auth | 1.11.0 | MIT |
| @azure/core-client | 1.11.2 | MIT |
| @azure/core-lro | 2.7.2 | MIT |
| @azure/core-paging | 1.7.0 | MIT |
| @azure/core-process | 1.0.0 | MIT |
| @azure/core-rest-pipeline | 1.25.1 | MIT |
| @azure/core-tracing | 1.4.0 | MIT |
| @azure/core-util | 1.14.0 | MIT |
| @azure/identity | 4.14.1 | MIT |
| @azure/keyvault-common | 2.1.1 | MIT |
| @azure/keyvault-keys | 4.11.0 | MIT |
| @azure/logger | 1.4.0 | MIT |
| @azure/msal-browser | 5.31.2 | MIT |
| @azure/msal-common | 16.18.0 | MIT |
| @azure/msal-node | 7.2.4 | MIT |
| @tediousjs/connection-string | 1.1.3 | MIT |
| @types/node | 26.6.12 | MIT |
| @types/readable-stream | 4.0.25 | MIT |
| @typespec/ts-http-runtime | 0.3.11 | MIT |
| abort-controller | 3.0.0 | MIT |
| agent-base | 7.1.4 | MIT |
| base64-js | 1.5.1 | MIT |
| bl | 6.1.6 | MIT |
| buffer | 6.0.3 | MIT |
| buffer-equal-constant-time | 1.0.1 | BSD-3-Clause |
| bundle-name | 4.1.1 | MIT |
| commander | 11.1.0 | MIT |
| debug | 4.4.3 | MIT |
| default-browser | 5.5.1 | MIT |
| default-browser-id | 5.0.1 | MIT |
| define-lazy-prop | 3.0.0 | MIT |
| ecdsa-sig-formatter | 1.0.11 | Apache-2.0 |
| event-target-shim | 5.0.1 | MIT |
| events | 3.3.0 | MIT |
| http-proxy-agent | 7.0.2 | MIT |
| https-proxy-agent | 7.0.6 | MIT |
| iconv-lite | 0.7.3 | MIT |
| ieee754 | 1.2.1 | BSD-3-Clause |
| inherits | 2.0.4 | ISC |
| is-docker | 3.0.0 | MIT |
| is-in-ssh | 1.0.0 | MIT |
| is-inside-container | 1.0.0 | MIT |
| is-wsl | 3.1.1 | MIT |
| js-md4 | 0.3.2 | MIT |
| jsonwebtoken | 9.0.3 | MIT |
| jwa | 2.0.1 | MIT |
| jws | 4.0.1 | MIT |
| lodash.includes | 4.3.0 | MIT |
| lodash.isboolean | 3.0.3 | MIT |
| lodash.isinteger | 4.0.4 | MIT |
| lodash.isnumber | 3.0.3 | MIT |
| lodash.isplainobject | 4.0.6 | MIT |
| lodash.isstring | 4.0.1 | MIT |
| lodash.once | 4.1.1 | MIT |
| ms | 2.1.3 | MIT |
| mssql | 12.8.4 | MIT |
| native-duplexpair | 1.0.0 | MIT |
| open | 11.0.4 | MIT |
| powershell-utils | 0.2.1 | MIT |
| process | 0.11.10 | MIT |
| readable-stream | 4.8.0 | MIT |
| run-applescript | 7.1.0 | MIT |
| safe-buffer | 5.2.1 | MIT |
| safer-buffer | 2.1.2 | MIT |
| semver | 7.8.6 | ISC |
| string_decoder | 1.4.0 | MIT |
| tarn | 3.1.2 | MIT |
| tedious | 20.4.4 | MIT |
| tslib | 2.9.1 | 0BSD |
| undici-types | 8.9.0 | MIT |
| wsl-utils | 1.0.1 | MIT |

## Microsoft Fabric icon

The tile icon in `renderer.js` is `fabric_48_color.svg` from Microsoft's npm package `@fabric-msft/svg-icons` 13.0.0 (MIT, "for use in Microsoft Fabric platform extension development"), with only a `viewBox` added so it scales. Microsoft Fabric and its logo are trademarks of Microsoft; the icon is used only to label connections to Microsoft Fabric, unchanged in shape and colour, next to the product name.
