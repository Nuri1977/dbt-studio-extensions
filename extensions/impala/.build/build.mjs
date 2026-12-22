// Rebuilds ../vendor/hive-driver.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// hive-driver and the Thrift library are plain JavaScript, so one CommonJS
// file for Node is enough. The licenses of the bundled packages are kept
// at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'hive-driver.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  // Kerberos needs the native `kerberos` package, which the extension does
  // not ship; hive-driver only loads it when asked to (it is never asked).
  external: ['kerberos'],
  banner: {
    js: '// hive-driver 1.0.1 bundled for the Rosetta Studio Apache Impala extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
