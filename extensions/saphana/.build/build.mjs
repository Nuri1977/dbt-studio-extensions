// Rebuilds ../vendor/hdb.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// hdb is plain JavaScript, so one CommonJS file for Node is enough. Its
// optional dependency lz4-wasm-nodejs (network compression, WebAssembly) is
// kept out: hdb's require of it fails inside a try block, and it then does
// not ask the server for compressed packets.
// The licenses of the bundled packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'hdb.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  external: ['lz4-wasm-nodejs'],
  banner: {
    js: '// hdb 2.30.1 (Copyright SAP SE, Apache License 2.0) with iconv-lite 0.7.0 and safer-buffer 2.1.2 (MIT), bundled for the Rosetta Studio SAP HANA extension. Rebuilt by .build/build.mjs; do not edit. See LICENSES.md.',
  },
});
