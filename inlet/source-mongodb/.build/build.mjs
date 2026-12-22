// Rebuilds ../vendor/mongodb.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// The driver is plain JavaScript, bundled into one CommonJS file so the
// source needs nothing from Studio or another extension to reach the
// database. Optional add-ons the driver loads only when a setting asks for
// them stay out. The licenses of the bundled packages go to ../vendor/LICENSES.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const result = await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'mongodb.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  metafile: true,
  legalComments: 'none',
  logLevel: 'info',
  external: ['kerberos', 'snappy', 'socks', 'aws4', '@mongodb-js/zstd', 'mongodb-client-encryption', '@aws-sdk/credential-providers', 'gcp-metadata'],
  banner: { js: '// mongodb 6.22.0 bundled for this Rosetta Inlet source. Rebuilt by .build/build.mjs; do not edit. Licenses: LICENSES.md.' },
});
// Every package that went into the bundle, with its license text.
const packages = new Map();
for (const input of Object.keys(result.metafile.inputs)) {
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (m) packages.set(m[1], path.join(here, input.slice(0, input.indexOf(m[1]) + m[1].length)));
}
const sections = [...packages.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, dir]) => {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = fs.readdirSync(dir).find((f) => /^(license|licence|copying)/i.test(f));
  const text = file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : `License: ${pkg.license || 'see the package'}`;
  return `## ${name} ${pkg.version}\n\n${text}\n`;
});
fs.writeFileSync(path.join(here, '..', 'vendor', 'LICENSES.md'), `# Licenses of the packages in mongodb.js\n\n${sections.join('\n')}`);
