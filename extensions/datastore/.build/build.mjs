// Rebuilds ../vendor/datastore.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// @google-cloud/datastore, google-gax, @grpc/grpc-js and
// google-auth-library are plain JavaScript, so one CommonJS file for Node
// is enough. The generated client's protos are JSON and are bundled with
// it. The licenses of the bundled packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'datastore.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// @google-cloud/datastore 11.4.2 bundled for the Rosetta Studio Google Cloud Datastore extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
