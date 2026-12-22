// Rebuilds ../vendor/pg.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// node-postgres is plain JavaScript, so one CommonJS file for Node is enough.
// The optional native binding (pg-native) and the Cloudflare socket are left out.
// The licenses of the bundled packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'pg.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  external: ['pg-native', 'pg-cloudflare', 'cloudflare:sockets'],
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// pg 8.23.1 (node-postgres) bundled for the Rosetta Studio Cloud PostgreSQL extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
