'use strict';
// The SFTP source of Rosetta Inlet: reads CSV, TSV, JSON lines and JSON
// files (gzip-compressed or not) from a folder on an SFTP server. Each file
// group is one table; reading files goes through the Inlet core's files kit
// (inlet.kit.files), and this file only lists and opens files over SFTP.
//
// Sign-in is by password or private key. The server's host key is checked
// against the SHA-256 fingerprint given in the form; with none given, the
// connection check shows the server's fingerprint so it can be pinned.

const crypto = require('node:crypto');
const path = require('node:path').posix;

const loadSsh = () => require('../vendor/ssh2.js'); // eslint-disable-line global-require

const fingerprintOf = (key) => `SHA256:${crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
const sameFingerprint = (a, b) => String(a || '').trim().replace(/^SHA256:/i, '').replace(/=+$/, '') === String(b || '').trim().replace(/^SHA256:/i, '').replace(/=+$/, '');

const spec = (files) => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-sftp',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'SFTP',
    required: ['host', 'username', 'credentials'],
    properties: {
      host: { type: 'string', title: 'Host', order: 0, examples: ['sftp.example.com'] },
      port: { type: 'integer', title: 'Port', default: 22, minimum: 1, maximum: 65535, order: 1 },
      username: { type: 'string', title: 'User name', order: 2 },
      credentials: {
        title: 'Sign in with',
        order: 3,
        type: 'object',
        oneOf: [
          {
            title: 'Password',
            required: ['auth_method', 'password'],
            properties: {
              auth_method: { type: 'string', const: 'password', order: 0 },
              password: { type: 'string', title: 'Password', secret: true, order: 1 },
            },
          },
          {
            title: 'Private key',
            required: ['auth_method', 'private_key'],
            properties: {
              auth_method: { type: 'string', const: 'private_key', order: 0 },
              private_key: { type: 'string', title: 'Private key', description: 'The whole key, in OpenSSH or PEM form.', secret: true, multiline: true, order: 1 },
              passphrase: { type: 'string', title: 'Key passphrase', description: 'Empty when the key has none.', secret: true, order: 2 },
            },
          },
        ],
      },
      host_key_sha256: {
        type: 'string',
        title: 'Host key fingerprint (SHA-256)',
        description: 'Checks that the server is the one you expect. Test the connection to see the server\'s fingerprint, then paste it here.',
        examples: ['SHA256:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU'],
        order: 4,
      },
      folder: { type: 'string', title: 'Folder', description: 'The folder that holds the files. File patterns are relative to it.', default: '/', order: 5 },
      ...files.groupsSpec(6),
      timeout_seconds: { type: 'integer', title: 'Connection timeout (seconds)', default: 20, minimum: 1, maximum: 300, order: 20 },
    },
  },
});

// How deep a listing has to go for the patterns: ** means all the way.
const depthFor = (groups) => {
  const patterns = (groups || []).flatMap((g) => (g && (g.pattern || g.patterns) ? [].concat(g.pattern || g.patterns) : []));
  if (!patterns.length) return 0;
  if (patterns.some((p) => String(p).includes('**'))) return Infinity;
  return Math.max(...patterns.map((p) => String(p).split('/').length - 1));
};

const MAX_DEPTH = 20;
const MAX_FILES = 100000;

// A provider over one SSH connection, opened when first needed and closed
// once nothing has used it for a few seconds.
const createSftpProvider = (config, { depth = 0, idleMs = 5000 } = {}) => {
  let session = null; // Promise<{ client, sftp }>
  let busy = 0;
  let idle = null;
  let seenFingerprint = null;
  const root = path.normalize(config.folder || '/');

  const close = () => {
    if (!session) return;
    const s = session;
    session = null;
    s.then(({ client }) => client.end()).catch(() => {});
  };
  const touch = () => {
    if (idle) clearTimeout(idle);
    idle = null;
    if (busy === 0) {
      idle = setTimeout(close, idleMs);
      if (idle.unref) idle.unref();
    }
  };

  const connect = () => {
    if (session) return session;
    const { Client } = loadSsh();
    session = new Promise((resolve, reject) => {
      const client = new Client();
      const credentials = config.credentials || {};
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        session = null;
        client.end();
        reject(error);
      };
      client
        .on('ready', () => {
          client.sftp((error, sftp) => {
            if (error) return fail(new Error(`The server signed us in but refused SFTP: ${error.message}`));
            settled = true;
            return resolve({ client, sftp });
          });
        })
        .on('error', (error) => {
          const level = error.level === 'client-authentication' ? `The server refused the sign-in for ${config.username}` : error.message;
          fail(new Error(level));
        })
        .on('close', () => {
          if (!settled) fail(new Error('The server closed the connection'));
          else session = null;
        });
      try {
        client.connect({
          host: config.host,
          port: config.port || 22,
          username: config.username,
          readyTimeout: (config.timeout_seconds || 20) * 1000,
          keepaliveInterval: 15000,
          ...(credentials.auth_method === 'private_key'
            ? { privateKey: credentials.private_key, passphrase: credentials.passphrase || undefined }
            : { password: credentials.password }),
          hostVerifier: (key) => {
            seenFingerprint = fingerprintOf(key);
            if (!config.host_key_sha256) return true;
            const ok = sameFingerprint(seenFingerprint, config.host_key_sha256);
            if (!ok) {
              settled = true;
              session = null;
              reject(new Error(`The server's host key (${seenFingerprint}) is not the one in the form. If the server's key changed on purpose, put the new fingerprint in; otherwise this may not be your server.`));
            }
            return ok;
          },
        });
      } catch (error) {
        fail(error);
      }
    });
    return session;
  };

  const call = async (fn) => {
    busy += 1;
    try {
      const { sftp } = await connect();
      return await fn(sftp);
    } finally {
      busy -= 1;
      touch();
    }
  };

  const readdir = (sftp, dir) =>
    new Promise((resolve, reject) => {
      sftp.readdir(dir, (error, list) => {
        if (error) reject(new Error(error.code === 2 ? `The folder ${dir} does not exist on the server` : error.code === 3 ? `The server does not let ${config.username} read ${dir}` : `${dir}: ${error.message}`));
        else resolve(list);
      });
    });

  const list = () =>
    call(async (sftp) => {
      const out = [];
      const walk = async (dir, level) => {
        const entries = await readdir(sftp, dir);
        entries.sort((a, b) => a.filename.localeCompare(b.filename));
        for (const entry of entries) {
          if (entry.filename === '.' || entry.filename === '..') continue;
          const full = path.join(dir, entry.filename);
          const relative = path.relative(root, full);
          if (entry.attrs.isDirectory()) {
            if (level < Math.min(depth, MAX_DEPTH)) await walk(full, level + 1); // eslint-disable-line no-await-in-loop
          } else if (entry.attrs.isFile()) {
            out.push({ path: full, relative, size: entry.attrs.size, modified: new Date(entry.attrs.mtime * 1000) });
            if (out.length > MAX_FILES) throw new Error(`The folder holds more than ${MAX_FILES} files; use a narrower folder or pattern`);
          }
        }
      };
      await walk(root, 0);
      return out;
    });

  // A readable stream of one file. The connection stays open while it is read.
  const open = async (file) => {
    busy += 1;
    try {
      const { sftp } = await connect();
      const stream = sftp.createReadStream(file, { highWaterMark: 256 * 1024 });
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        busy -= 1;
        touch();
      };
      stream.once('close', release);
      stream.once('end', release);
      stream.once('error', release);
      return stream;
    } catch (error) {
      busy -= 1;
      touch();
      throw error;
    }
  };

  return { list, open, close, fingerprint: () => seenFingerprint, root };
};

const createSftpSource = (inlet, { providerFor = createSftpProvider } = {}) => {
  const { Source } = inlet.kit;
  const { files } = inlet.kit;
  const { ConfigError } = inlet.protocol;

  const check = (config) => {
    if (!config.host) throw new ConfigError('Give the server\'s host');
    if (!config.username) throw new ConfigError('Give the user name');
    const c = config.credentials || {};
    if (c.auth_method === 'private_key' ? !c.private_key : !c.password) throw new ConfigError(c.auth_method === 'private_key' ? 'Paste the private key' : 'Give the password');
  };

  class SftpSource extends Source {
    constructor() {
      super({ type: 'source-sftp', displayName: 'SFTP files', description: 'Reads CSV, TSV, JSON lines and JSON files from a folder on an SFTP server.', icon: inlet.kit.badgeIcon('SFTP', '#4A5568'), releaseStage: 'alpha' });
    }

    spec() {
      return spec(files);
    }

    async checkConnection(config) {
      check(config);
      const provider = providerFor(config, { depth: depthFor(config.streams), idleMs: 100 });
      try {
        const listing = await provider.list();
        const groups = await files.groupsOf({ list: async () => listing }, config.streams);
        const counts = groups.map((g) => {
          const match = files.matcher(g.patterns);
          const n = listing.filter((f) => match(f.relative || f.path)).length;
          return `${g.name}: ${n} file${n === 1 ? '' : 's'}`;
        });
        const pin = config.host_key_sha256 ? '' : ` Host key ${provider.fingerprint()}: paste it into the fingerprint field to check it on every connection.`;
        return [true, `Signed in to ${config.host}. ${groups.length ? counts.join(', ') : `No CSV or JSON files in ${provider.root}`}.${pin}`];
      } catch (error) {
        return [false, error.message];
      } finally {
        provider.close();
      }
    }

    async streams(config) {
      check(config);
      const provider = files.cachedProvider(providerFor(config, { depth: depthFor(config.streams) }));
      return files.fileStreams(provider, config.streams, { namespace: null, sampleFiles: config.sample_files, sampleRows: config.sample_rows });
    }
  }

  return new SftpSource();
};

module.exports = { createSftpSource, createSftpProvider, depthFor, fingerprintOf, sameFingerprint, spec };
