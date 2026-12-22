// Rebuilds ../vendor/flight.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// @grpc/grpc-js and apache-arrow are plain JavaScript, so one CommonJS file
// for Node is enough. The licenses of the bundled packages are kept at the
// end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'flight.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// @grpc/grpc-js 1.14.7 and apache-arrow 21.2.0 bundled for the Rosetta Studio Arrow Flight SQL extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
