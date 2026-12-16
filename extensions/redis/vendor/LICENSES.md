# Bundled packages

`redis.js` is [`@redis/client`](https://www.npmjs.com/package/@redis/client) 6.4.0, the client of node-redis (the official Redis client for Node.js, published as the [`redis`](https://www.npmjs.com/package/redis) package), bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. `@redis/client` has no dependencies of its own. Its optional add-ons (`@opentelemetry/api` for metrics, `@node-rs/xxhash` for the digest helper) are not bundled; the client loads them only when asked to. The module command sets of the `redis` package (`@redis/json`, `@redis/search`, `@redis/bloom`, `@redis/time-series`) are not bundled either: the extension sends every command as typed, so module commands (JSON.GET, FT.SEARCH, TS.RANGE ...) work without them.

| Package | Version | License |
|---|---|---|
| @redis/client | 6.4.0 | MIT |

The npm package carries no license file; its `package.json` names the MIT license, and the license text with its copyright line is in the node-redis repository: https://github.com/redis/node-redis/blob/master/LICENSE

```
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
