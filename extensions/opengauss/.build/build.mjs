// Rebuilds ../vendor/pg.js from the versions pinned in package.json:
//   npm ci --prefix .build && node .build/build.mjs
// node-postgres is plain JavaScript, so one CommonJS file for Node is enough.
// The optional native binding (pg-native) and the Cloudflare socket are left out.
// The licenses of the bundled packages are kept at the end of the file.
//
// openGauss asks for passwords with its own authentication requests (SHA256,
// MD5_SHA256, SM3), two of them on codes PostgreSQL uses for SASL. Two small
// hooks are added while bundling, and the build stops if either no longer
// fits the pinned sources:
//   - pg-protocol's parser hands an authentication message to
//     vendor/opengauss-auth.js first; it returns a message named
//     authenticationOpenGauss for openGauss's requests and null otherwise,
//     so PostgreSQL's own SASL still works;
//   - pg's client answers authenticationOpenGauss with the proof
//     opengauss-auth.js computes.
// vendor/opengauss-auth.js stays a separate, readable file, loaded at run time.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));

const replaceOnce = (source, file, from, to) => {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error(`openGauss hook: expected one match in ${file}, found ${count}: ${from}`);
  return source.replace(from, to);
};

const patches = {
  // pg-protocol/dist/parser.js
  [path.join('pg-protocol', 'dist', 'parser.js')]: (source, file) =>
    replaceOnce(
      source,
      file,
      'const parseAuthenticationResponse = (reader, length) => {\n    const code = reader.int32();\n',
      'const parseAuthenticationResponse = (reader, length) => {\n    const code = reader.int32();\n' +
        '    // openGauss: SHA256 / MD5_SHA256 / SM3 requests (see vendor/opengauss-auth.js).\n' +
        "    const openGauss = require('./opengauss-auth.js').parseRequest(code, reader.buffer.subarray(reader.offset, reader.offset + length - 8));\n" +
        '    if (openGauss) {\n        openGauss.length = length;\n        return openGauss;\n    }\n',
    ),
  // pg/lib/client.js
  [path.join('pg', 'lib', 'client.js')]: (source, file) => {
    let out = replaceOnce(
      source,
      file,
      "    con.on('authenticationSASLFinal', this._handleAuthSASLFinal.bind(this))\n",
      "    con.on('authenticationSASLFinal', this._handleAuthSASLFinal.bind(this))\n" +
        "    con.on('authenticationOpenGauss', this._handleAuthOpenGauss.bind(this))\n",
    );
    out = replaceOnce(
      out,
      file,
      '\nmodule.exports = Client\n',
      '\n// openGauss: answers its SHA256 / MD5_SHA256 / SM3 request (vendor/opengauss-auth.js).\n' +
        'Client.prototype._handleAuthOpenGauss = function (msg) {\n' +
        '  this._getPassword(() => {\n' +
        '    try {\n' +
        "      this.connection.password(require('./opengauss-auth.js').response(msg, this.user, this.password))\n" +
        '    } catch (e) {\n' +
        "      this.connection.emit('error', e)\n" +
        '    }\n' +
        '  })\n' +
        '}\n' +
        '\nmodule.exports = Client\n',
    );
    return out;
  },
};

const applied = new Set();
const openGaussHooks = {
  name: 'opengauss-hooks',
  setup(b) {
    // Left as a run-time require of vendor/opengauss-auth.js (next to pg.js).
    b.onResolve({ filter: /^\.\/opengauss-auth\.js$/ }, () => ({ path: './opengauss-auth.js', external: true }));
    b.onLoad({ filter: /[\\/](parser|client)\.js$/ }, (args) => {
      const key = Object.keys(patches).find((suffix) => args.path.endsWith(path.sep + suffix));
      if (!key) return undefined;
      applied.add(key);
      return { contents: patches[key](fs.readFileSync(args.path, 'utf8'), key), loader: 'js' };
    });
  },
};

await build({
  entryPoints: [path.join(here, 'entry.js')],
  outfile: path.join(here, '..', 'vendor', 'pg.js'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: true,
  external: ['pg-native', 'pg-cloudflare', 'cloudflare:sockets'],
  plugins: [openGaussHooks],
  legalComments: 'eof',
  logLevel: 'info',
  banner: {
    js: '// pg 8.23.1 (node-postgres) bundled for the Rosetta Studio openGauss extension, with openGauss authentication hooks. Rebuilt by .build/build.mjs; do not edit.',
  },
});
if (applied.size !== Object.keys(patches).length) {
  throw new Error(`openGauss hooks not applied to: ${Object.keys(patches).filter((key) => !applied.has(key)).join(', ')}`);
}
