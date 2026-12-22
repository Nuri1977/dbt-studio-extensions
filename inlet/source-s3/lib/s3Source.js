'use strict';
// The Amazon S3 source of Rosetta Inlet: reads CSV, TSV, JSON lines and JSON
// files (gzip-compressed or not) under a prefix of an S3 bucket, or of any
// S3-compatible store (MinIO, Cloudflare R2, Wasabi, Backblaze B2, DigitalOcean
// Spaces, Google Cloud Storage in its S3 mode) given its endpoint. Each file
// group is one table; reading files goes through the Inlet core's files kit
// (inlet.kit.files), and this file only lists and fetches objects.
//
// Requests are signed with AWS Signature Version 4, written here with
// Node's crypto, so the extension needs no AWS SDK.

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// RFC 3986 encoding as Signature Version 4 wants it: everything but
// A-Z a-z 0-9 - . _ ~ is percent-encoded; in a path, / stays.
const encode = (text, keepSlash = false) =>
  Array.from(Buffer.from(String(text), 'utf8'))
    .map((b) => {
      const c = String.fromCharCode(b);
      if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === '/')) return c;
      return `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
    })
    .join('');

const amzDate = (date) => date.toISOString().replace(/[:-]|\.\d{3}/g, '');

// The headers that sign a request. `request`: { method, host, path, query, headers, payloadHash }.
const signRequest = (request, { accessKeyId, secretAccessKey, sessionToken, region, service = 's3', date = new Date() }) => {
  const stamp = amzDate(date);
  const day = stamp.slice(0, 8);
  const payloadHash = request.payloadHash || EMPTY_SHA256;
  const headers = { ...(request.headers || {}), host: request.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': stamp };
  if (sessionToken) headers['x-amz-security-token'] = sessionToken;
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]));
  const names = Object.keys(lower).sort();
  const canonicalHeaders = names.map((k) => `${k}:${lower[k]}\n`).join('');
  const signedHeaders = names.join(';');
  const query = Object.entries(request.query || {})
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => [encode(k), encode(v)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonicalRequest = [request.method, encode(request.path, true), query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonicalRequest)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(stringToSign).digest('hex');
  return {
    headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` },
    query,
    canonicalRequest,
    stringToSign,
    signature,
  };
};

// ------------------------------------------------------------------ XML

const decodeXml = (text) =>
  String(text)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
const tag = (xml, name) => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? decodeXml(m[1]) : undefined;
};
const blocks = (xml, name) => {
  const out = [];
  const re = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g');
  let m;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
};

// ------------------------------------------------------------------ client

const spec = (files) => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-s3',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Amazon S3',
    required: ['bucket', 'credentials'],
    properties: {
      bucket: { type: 'string', title: 'Bucket', order: 0, examples: ['my-data-bucket'] },
      prefix: { type: 'string', title: 'Folder (prefix)', description: 'Only objects under this prefix. File patterns are relative to it.', examples: ['exports/'], order: 1 },
      region: { type: 'string', title: 'Region', default: 'us-east-1', order: 2 },
      credentials: {
        title: 'Sign in with',
        order: 3,
        type: 'object',
        oneOf: [
          {
            title: 'Access key',
            required: ['auth_method', 'access_key_id', 'secret_access_key'],
            properties: {
              auth_method: { type: 'string', const: 'access_key', order: 0 },
              access_key_id: { type: 'string', title: 'Access key ID', order: 1 },
              secret_access_key: { type: 'string', title: 'Secret access key', secret: true, order: 2 },
              session_token: { type: 'string', title: 'Session token', description: 'Only for temporary credentials.', secret: true, order: 3 },
            },
          },
          {
            title: 'None (a public bucket)',
            required: ['auth_method'],
            properties: { auth_method: { type: 'string', const: 'anonymous', order: 0 } },
          },
        ],
      },
      endpoint: {
        type: 'string',
        title: 'Endpoint',
        description: 'Empty for Amazon S3. For an S3-compatible store, its address, e.g. https://<account>.r2.cloudflarestorage.com.',
        order: 4,
      },
      path_style: { type: 'boolean', title: 'Path-style addresses', description: 'Bucket in the path instead of the host name. Most S3-compatible stores (MinIO) need it.', default: false, order: 5 },
      ...files.groupsSpec(6),
      timeout_seconds: { type: 'integer', title: 'Request timeout (seconds)', default: 60, minimum: 1, maximum: 600, order: 20 },
    },
  },
});

// Where requests go: { protocol, hostname, port, host, basePath }.
const addressOf = (config) => {
  const region = config.region || 'us-east-1';
  if (config.endpoint) {
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(config.endpoint) ? config.endpoint : `https://${config.endpoint}`);
    } catch (error) {
      throw new Error(`The endpoint ${config.endpoint} is not an address`);
    }
    const pathStyle = !!config.path_style;
    const hostname = pathStyle ? url.hostname : `${config.bucket}.${url.hostname}`;
    const port = url.port ? Number(url.port) : url.protocol === 'http:' ? 80 : 443;
    return { protocol: url.protocol, hostname, port, host: url.port ? `${hostname}:${url.port}` : hostname, basePath: pathStyle ? `/${config.bucket}` : '' };
  }
  // Dots in a bucket name break the TLS name of virtual-hosted addresses.
  const pathStyle = !!config.path_style || String(config.bucket).includes('.');
  const aws = region === 'us-east-1' ? 's3.amazonaws.com' : `s3.${region}.amazonaws.com`;
  const hostname = pathStyle ? aws : `${config.bucket}.${aws}`;
  return { protocol: 'https:', hostname, port: 443, host: hostname, basePath: pathStyle ? `/${config.bucket}` : '' };
};

const createS3Client = (config, { request: requestImpl } = {}) => {
  const address = addressOf(config);
  const credentials = config.credentials || {};
  const region = config.region || 'us-east-1';
  const timeout = (config.timeout_seconds || 60) * 1000;

  // Sends a GET and resolves to the response (a readable stream) once its
  // status is known. Errors carry S3's code and message.
  const get = (key, query = {}) =>
    new Promise((resolve, reject) => {
      const path = `${address.basePath}/${key}`;
      let headers = { host: address.host };
      let queryText = Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${encode(k)}=${encode(v)}`)
        .join('&');
      if (credentials.auth_method !== 'anonymous') {
        const signed = signRequest({ method: 'GET', host: address.host, path, query }, { accessKeyId: credentials.access_key_id, secretAccessKey: credentials.secret_access_key, sessionToken: credentials.session_token, region });
        headers = signed.headers;
        queryText = signed.query;
      }
      const lib = address.protocol === 'http:' ? http : https;
      const req = (requestImpl || lib.request)(
        { method: 'GET', hostname: address.hostname, port: address.port, path: `${encode(path, true)}${queryText ? `?${queryText}` : ''}`, headers, timeout },
        (res) => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(res);
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c) => {
            if (body.length < 8192) body += c;
          });
          res.on('end', () => {
            const code = tag(body, 'Code') || `HTTP ${res.statusCode}`;
            const text = tag(body, 'Message') || '';
            const hint = {
              NoSuchBucket: `The bucket ${config.bucket} does not exist`,
              AccessDenied: 'The credentials may not read this bucket or object',
              InvalidAccessKeyId: 'The access key ID is not known to the store',
              SignatureDoesNotMatch: 'The secret access key does not match the access key ID',
              PermanentRedirect: `The bucket is in another region; set Region to the bucket's region`,
              AuthorizationHeaderMalformed: `The bucket is in another region${tag(body, 'Region') ? ` (${tag(body, 'Region')})` : ''}; set Region to it`,
            }[code];
            const error = new Error(`${hint || code}${text && !hint ? `: ${text}` : ''} (${code})`);
            error.code = code;
            error.status = res.statusCode;
            reject(error);
          });
        },
      );
      req.on('timeout', () => req.destroy(new Error(`The store did not answer within ${timeout / 1000} seconds`)));
      req.on('error', (error) => reject(error.code === 'ENOTFOUND' ? new Error(`${address.hostname} is not a known host`) : error));
      req.end();
    });

  const text = async (res) => {
    let body = '';
    res.setEncoding('utf8');
    for await (const c of res) body += c;
    return body;
  };

  // Every object under the prefix, page by page. With `flat`, only the
  // objects directly under it (a delimiter of /).
  const listObjects = async ({ prefix = '', flat = false, max = 100000 } = {}) => {
    const out = [];
    let token;
    do {
      // eslint-disable-next-line no-await-in-loop
      const xml = await text(await get('', { 'list-type': '2', prefix: prefix || undefined, delimiter: flat ? '/' : undefined, 'continuation-token': token, 'max-keys': '1000' }));
      for (const block of blocks(xml, 'Contents')) {
        out.push({ key: tag(block, 'Key'), size: Number(tag(block, 'Size') || 0), modified: tag(block, 'LastModified') });
      }
      if (out.length > max) throw new Error(`The prefix holds more than ${max} objects; use a narrower prefix or pattern`);
      token = tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextContinuationToken') : undefined;
    } while (token);
    return out;
  };

  return { get, listObjects, address };
};

const depthFor = (groups) => {
  const patterns = (groups || []).flatMap((g) => (g && (g.pattern || g.patterns) ? [].concat(g.pattern || g.patterns) : []));
  if (!patterns.length) return 0;
  return patterns.some((p) => String(p).includes('/') || String(p).includes('**')) ? Infinity : 0;
};

// The files kit's provider over a bucket and prefix.
const createS3Provider = (config, options = {}) => {
  const client = createS3Client(config, options);
  const prefix = config.prefix ? `${String(config.prefix).replace(/^\/+/, '').replace(/\/*$/, '')}/` : '';
  const flat = depthFor(config.streams) === 0;
  return {
    root: `s3://${config.bucket}/${prefix}`,
    list: async () => {
      const objects = await client.listObjects({ prefix, flat });
      return objects
        .filter((o) => o.key && !o.key.endsWith('/'))
        .map((o) => ({ path: `s3://${config.bucket}/${o.key}`, key: o.key, relative: o.key.slice(prefix.length), size: o.size, modified: o.modified }));
    },
    open: (path) => client.get(path.slice(`s3://${config.bucket}/`.length)),
    client,
  };
};

const createS3Source = (inlet, { providerFor = createS3Provider } = {}) => {
  const { Source, files } = inlet.kit;
  const { ConfigError } = inlet.protocol;

  const check = (config) => {
    if (!config.bucket) throw new ConfigError('Give the bucket');
    if (!/^[a-z0-9][a-z0-9.\-_]{1,254}$/i.test(config.bucket)) throw new ConfigError(`${config.bucket} is not a bucket name`);
    const c = config.credentials || {};
    if (c.auth_method !== 'anonymous' && (!c.access_key_id || !c.secret_access_key)) throw new ConfigError('Give the access key ID and the secret access key');
  };

  class S3Source extends Source {
    constructor() {
      super({ type: 'source-s3', displayName: 'Amazon S3', description: 'Reads CSV, TSV, JSON lines and JSON files from an S3 bucket or an S3-compatible store.', icon: inlet.kit.badgeIcon('S3', '#E25444'), releaseStage: 'alpha' });
    }

    spec() {
      return spec(files);
    }

    async checkConnection(config) {
      check(config);
      try {
        const provider = providerFor(config);
        const listing = await provider.list();
        const groups = await files.groupsOf({ list: async () => listing }, config.streams);
        const counts = groups.map((g) => {
          const match = files.matcher(g.patterns);
          const n = listing.filter((f) => match(f.relative)).length;
          return `${g.name}: ${n} file${n === 1 ? '' : 's'}`;
        });
        return [true, `Read ${provider.root}. ${groups.length ? counts.join(', ') : 'No CSV or JSON files there'}.`];
      } catch (error) {
        return [false, error.message];
      }
    }

    async streams(config) {
      check(config);
      const provider = files.cachedProvider(providerFor(config));
      return files.fileStreams(provider, config.streams, { namespace: null, sampleFiles: config.sample_files, sampleRows: config.sample_rows });
    }
  }

  return new S3Source();
};

module.exports = { createS3Source, createS3Client, createS3Provider, signRequest, encode, addressOf, depthFor, decodeXml, spec };
