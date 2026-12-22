# Bundled packages

`ssh2.js` is [`ssh2`](https://www.npmjs.com/package/ssh2) 1.17.0 (an SSH2 client written in JavaScript) with its dependencies, bundled into one file by `../.build/build.mjs` so the extension installs without `npm install`. ssh2's optional native add-ons (`cpu-features` and its own crypto binding) are not bundled; it uses Node's crypto without them.

| Package | Version | License |
|---|---|---|
| ssh2 | 1.17.0 | MIT |
| asn1 | 0.2.6 | MIT |
| bcrypt-pbkdf | 1.0.2 | BSD-3-Clause |
| safer-buffer | 2.1.2 | MIT |
| tweetnacl | 0.14.5 | Unlicense |

The license texts are kept at the end of `ssh2.js`.
