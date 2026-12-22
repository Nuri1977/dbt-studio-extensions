// Rebuilds ../vendor/ws.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// ws is plain JavaScript, so one CommonJS file for Node is enough. Its
// optional native helpers (bufferutil, utf-8-validate) are left out: ws
// falls back to its own JavaScript code when they are missing.
// ws has no license comments in its source; its license is in
// ../vendor/LICENSES.md.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'ws.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  external: ['bufferutil', 'utf-8-validate'],
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// ws 8.23.2 bundled for the Rosetta Studio Exasol extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
