// Rebuilds ../vendor/redis.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// The client is plain JavaScript, so one CommonJS file for Node is enough.
// Its optional add-ons stay external: the client loads them only when asked
// to (OpenTelemetry metrics, the xxhash digest helper) and reports them
// missing otherwise. The license of the bundled package is kept at the end
// of the file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'redis.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  external: ['@opentelemetry/api', '@node-rs/xxhash'],
  banner: {
    js: '// @redis/client 6.4.0 (node-redis, the official redis package) bundled for the Rosetta Studio Redis extension. Rebuilt by .build/build.mjs; do not edit.',
  },
});
