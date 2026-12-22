// Rebuilds ../vendor/ssh2.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// ssh2 is plain JavaScript. Its optional native add-ons (cpu-features, and
// the sshcrypto binding it builds with nan) stay out: without them ssh2
// uses Node's own crypto, which is what runs inside Rosetta Studio.
// The license texts of the bundled packages are appended at the end of the file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED = ['ssh2', 'asn1', 'bcrypt-pbkdf', 'safer-buffer', 'tweetnacl'];
const licenses = BUNDLED.map((name) => {
  const dir = path.join(here, 'node_modules', name);
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const text = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8').replace(/\*\//g, '* /').trim();
  return `/*\n${name} ${version}\n\n${text}\n*/`;
}).join('\n');
await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'ssh2.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info',
  external: ['cpu-features', 'nan', './crypto/build/Release/sshcrypto.node'],
  footer: { js: licenses },
  banner: {
    js: '// ssh2 1.17.0 bundled for the Rosetta Inlet SFTP source. Rebuilt by .build/build.mjs; do not edit.',
  },
});
