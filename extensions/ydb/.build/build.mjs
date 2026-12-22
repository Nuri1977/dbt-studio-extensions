// Rebuilds ../vendor/ydb.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// ydb-sdk and @grpc/grpc-js are plain JavaScript, so one CommonJS file for
// Node is enough. The licenses of the bundled packages are kept at the end
// of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'ydb.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  // The Yandex Cloud SDK is an optional peer of ydb-sdk (service-account
  // keys of Yandex Cloud); this extension does not use it.
  external: ['@yandex-cloud/nodejs-sdk'],
  banner: {
    js: '// ydb-sdk 5.11.1 bundled for the Rosetta Studio YDB extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
