// Rebuilds ../vendor/cassandra-driver.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// The driver is plain JavaScript, so one CommonJS file for Node is enough.
// The licenses of the bundled packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'cassandra-driver.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// cassandra-driver 4.10.0 bundled for the Rosetta Studio Apache Cassandra and ScyllaDB extensions. Rebuilt by .build/build.mjs; do not edit.',
  },
});
