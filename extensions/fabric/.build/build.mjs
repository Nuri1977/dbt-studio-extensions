// Rebuilds ../vendor/mssql.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// All of it is plain JavaScript, so one CommonJS file for Node is enough.
// The licenses of the bundled packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'mssql.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// mssql 12.8.4 (tedious), @azure/identity 4.14.1 and @azure/msal-node 7.2.4 bundled for the Rosetta Studio Microsoft Fabric extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
