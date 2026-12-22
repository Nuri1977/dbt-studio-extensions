// Rebuilds ../vendor/node-firebird.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// node-firebird is plain JavaScript with no dependencies, so one CommonJS
// file for Node is enough. It loads two optional packages only when asked
// to (`native: true` needs node-firebird-driver-native and libfbclient,
// `wasm: true` needs firebird-wasm); the extension uses neither, so they are
// left out. The bundle is not minified, so node-firebird's source (MPL-2.0)
// stays readable in it. Its license is kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'node-firebird.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: false,
  legalComments: 'eof',
  logLevel: 'info',
  external: ['node-firebird-driver-native', 'firebird-wasm'],
  banner: {
    js: '// node-firebird 2.28.0 (Copyright Henri Gourvest and contributors, Mozilla Public License 2.0), bundled for the Rosetta Studio Firebird extension. Source: https://github.com/hgourvest/node-firebird and the npm package node-firebird@2.28.0. Rebuilt by .build/build.mjs; do not edit. See LICENSES.md.',
  },
});
