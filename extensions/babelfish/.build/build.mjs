// Rebuilds the two bundled drivers from the versions pinned in package.json:
//   npm install --prefix .build && node .build/build.mjs
// vendor/pg.js     node-postgres, for Babelfish's PostgreSQL port
// vendor/mssql.js  mssql (tedious), for Babelfish's TDS port
// The shipped files are the same builds as extensions/citus/vendor/pg.js and
// extensions/sqlserver/vendor/mssql.js; those folders' .build/package-lock.json
// pin every transitive version. Licenses are kept at the end of each file.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const common = { bundle: true, platform: 'node', target: 'node18', format: 'cjs', minify: true, legalComments: 'eof', logLevel: 'info' };
await build({
  ...common,
  entryPoints: [path.join(here, 'entry-pg.js')],
  outfile: path.join(here, '..', 'vendor', 'pg.js'),
  external: ['pg-native', 'pg-cloudflare', 'cloudflare:sockets'],
});
await build({
  ...common,
  entryPoints: [path.join(here, 'entry-mssql.js')],
  outfile: path.join(here, '..', 'vendor', 'mssql.js'),
});
