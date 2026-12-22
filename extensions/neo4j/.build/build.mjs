// Rebuilds ../vendor/neo4j-driver.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// The driver is plain JavaScript, so one CommonJS file for Node is enough.
// Its dependencies (neo4j-driver-core, neo4j-driver-bolt-connection, rxjs,
// buffer, string_decoder) are bundled with it. The licenses of the bundled
// packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'neo4j-driver.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// neo4j-driver 6.3.2 bundled for the Rosetta Studio Neo4j extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
