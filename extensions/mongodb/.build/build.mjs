// Rebuilds ../vendor/mongodb.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// The driver is plain JavaScript, so one CommonJS file for Node is enough.
// Its optional add-ons stay external: the driver loads them only when a
// connection asks for them (Kerberos, compression, client-side encryption,
// AWS or GCP sign-in, a SOCKS5 proxy) and reports them missing otherwise.
// The licenses of the bundled packages are kept at the end of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'mongodb.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  external: [
    'kerberos',
    'snappy',
    'socks',
    'aws4',
    '@mongodb-js/zstd',
    'mongodb-client-encryption',
    '@aws-sdk/credential-providers',
    'gcp-metadata',
  ],
  banner: {
    js: '// mongodb 6.22.0 bundled for the Rosetta Studio MongoDB extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
