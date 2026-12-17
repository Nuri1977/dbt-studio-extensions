// openGauss password authentication for node-postgres.
//
// openGauss speaks PostgreSQL's wire protocol, but by default it keeps
// passwords as SHA256 (or SM3) keys and asks for them with its own
// authentication requests, which use codes PostgreSQL gives to SASL:
//
//   10  AUTH_REQ_SHA256      password stored as sha256 (pg_hba.conf `sha256`)
//   11  AUTH_REQ_MD5_SHA256  pg_hba.conf `md5`, password stored as sha256 only
//   13  AUTH_REQ_SM3         password stored as sm3 (pg_hba.conf `sm3`)
//
// The stock pg driver reads 10 as a SASL mechanism list and fails. The
// bundled pg (vendor/pg.js) is built with two small hooks (see
// ../.build/build.mjs): its message parser asks parseRequest() first, and
// its client answers the message it returns with response().
//
// For a startup at protocol 3.0 (what pg sends) the server's request is
//   int32 stored method (0 plain, 1 md5, 2 sha256, 3 sm3)
//   64 hex characters  salt
//   8 hex characters   token (a random challenge)
//   64 hex characters  server signature (protocol 3.0 to 3.49 only)
//   int32              iteration count (protocol 3.51 and later only)
// and the client proves it knows the password the way RFC 5802 (SCRAM) does:
//   K           = PBKDF2-HMAC-SHA1(password, salt, iterations, 32 bytes)
//   ClientKey   = HMAC-SHA256(K, "Client Key")
//   StoredKey   = SHA256(ClientKey)              (SM3(ClientKey) for sm3)
//   proof       = HMAC-SHA256(StoredKey, token) XOR ClientKey, sent as hex
// The server signature HMAC-SHA256(ServerKey, token), with
// ServerKey = HMAC-SHA256(K, "Sever Key") (sic; "Server Key" for sm3), lets
// the client check that the server knows the password too before it answers.
// The iteration count is not sent at protocol 3.0, so it is found from the
// server signature: openGauss's default 10000 (auth_iteration_count) first,
// then the older default 2048.
//
// Checked against openGauss 7.0.0-RC3: the keys it stores in pg_authid, its
// server signatures, and its accept / reject answers to these proofs.

'use strict';

const crypto = require('crypto');

const AUTH_SHA256 = 10;
const AUTH_MD5_SHA256 = 11;
const AUTH_SM3 = 13;
const METHOD_PLAIN = 0;
const METHOD_MD5 = 1;
const METHOD_SHA256 = 2;
const METHOD_SM3 = 3;
const SALT_HEX = 64;
const TOKEN_HEX = 8;
const SIGNATURE_HEX = 64;
const DEFAULT_ITERATIONS = 10000;
const ITERATION_GUESSES = [10000, 2048];

const HEX = /^[0-9a-f]+$/i;
const isHex = (buffer, length) => buffer.length >= length && HEX.test(buffer.subarray(0, length).toString('latin1'));

const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const hash = (algorithm, data) => crypto.createHash(algorithm).update(data).digest();
const xor = (a, b) => {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = a[i] ^ b[i];
  return out;
};

// The keys openGauss derives from a password (as stored in pg_authid).
const deriveKeys = (password, saltHex, iterations, algorithm) => {
  const k = crypto.pbkdf2Sync(Buffer.from(String(password), 'utf8'), Buffer.from(saltHex, 'hex'), iterations, 32, 'sha1');
  const clientKey = hmac(k, 'Client Key');
  const serverKey = hmac(k, algorithm === 'sm3' ? 'Server Key' : 'Sever Key');
  const storedKey = hash(algorithm === 'sm3' ? 'sm3' : 'sha256', clientKey);
  return { clientKey, serverKey, storedKey };
};

// The proof the server checks: HMAC(StoredKey, token) XOR ClientKey, as hex.
const clientProof = (keys, tokenHex) => xor(hmac(keys.storedKey, Buffer.from(tokenHex, 'hex')), keys.clientKey).toString('hex');

const serverSignature = (keys, tokenHex) => hmac(keys.serverKey, Buffer.from(tokenHex, 'hex')).toString('hex');

// openGauss writes the iteration count at the end of a stored sha256
// password as 11 letters: decimal digits, least significant first, each
// shifted by a fixed key. AUTH_REQ_MD5_SHA256 hashes the stored text with
// that tail, so the client rebuilds it.
const ITERATION_KEY = [4, 2, 3, 5, 3, 2, 4, 5, 0, 3, 4];
const iterationTail = (iterations) => {
  const digits = String(Math.trunc(iterations)).split('').reverse();
  return ITERATION_KEY.map((shift, i) => String.fromCharCode(97 + shift + Number(digits[i] || 0))).join('');
};

// The request in a message from the server, or null when the message is
// not one of openGauss's (a PostgreSQL SASL request, for instance).
// `payload` is what follows the int32 code.
const parseRequest = (code, payload) => {
  if (!Buffer.isBuffer(payload)) return null;
  if (code === AUTH_SHA256 || code === AUTH_SM3) {
    // A SASL request starts with a mechanism name, never with 0x00.
    if (payload.length < 4 || payload[0] !== 0) return null;
    const method = payload.readInt32BE(0);
    if (method === METHOD_MD5) {
      if (payload.length !== 8) return null;
      return { name: 'authenticationOpenGauss', code, method, md5Salt: Buffer.from(payload.subarray(4, 8)) };
    }
    if (![METHOD_PLAIN, METHOD_SHA256, METHOD_SM3].includes(method)) return null;
    const rest = payload.subarray(4);
    if (!isHex(rest, SALT_HEX + TOKEN_HEX)) return null;
    const request = {
      name: 'authenticationOpenGauss',
      code,
      method,
      salt: rest.subarray(0, SALT_HEX).toString('latin1'),
      token: rest.subarray(SALT_HEX, SALT_HEX + TOKEN_HEX).toString('latin1'),
      serverSignature: null,
      iterations: null,
    };
    const tail = rest.subarray(SALT_HEX + TOKEN_HEX);
    if (tail.length >= SIGNATURE_HEX && isHex(tail, SIGNATURE_HEX)) {
      request.serverSignature = tail.subarray(0, SIGNATURE_HEX).toString('latin1').toLowerCase();
    } else if (tail.length === 4) {
      request.iterations = tail.readInt32BE(0);
    }
    return request;
  }
  if (code === AUTH_MD5_SHA256) {
    // PostgreSQL's SASLContinue (also 11) carries "r=...": not hex.
    if (payload.length !== SALT_HEX + 4 || !isHex(payload, SALT_HEX)) return null;
    return {
      name: 'authenticationOpenGauss',
      code,
      method: METHOD_SHA256,
      salt: payload.subarray(0, SALT_HEX).toString('latin1'),
      md5Salt: Buffer.from(payload.subarray(SALT_HEX)),
    };
  }
  return null;
};

const denied = () =>
  new Error(
    'Invalid username/password, login denied. (openGauss: the server\'s signature does not match this password, so no answer was sent.)',
  );

// What the client sends back (a PasswordMessage), for a request from
// parseRequest().
const response = (request, user, password) => {
  if (password === null || password === undefined) throw new Error('openGauss asked for a password, and none is set');
  const text = String(password);
  if (request.code === AUTH_MD5_SHA256) {
    // pg_hba.conf says md5, the password is stored as sha256: md5 over the
    // stored text (salt, server key, stored key, iteration tail) and the salt.
    const keys = deriveKeys(text, request.salt, DEFAULT_ITERATIONS, 'sha256');
    const stored = request.salt + keys.serverKey.toString('hex') + keys.storedKey.toString('hex') + iterationTail(DEFAULT_ITERATIONS);
    return `md5${crypto.createHash('md5').update(stored).update(request.md5Salt).digest('hex')}`;
  }
  if (request.method === METHOD_MD5) {
    // Not seen from a real server (openGauss sends PostgreSQL's plain md5
    // request for a password stored as md5), so not answered.
    throw new Error('openGauss asked for a sha256 answer for a password stored as md5. Set the password again with password_encryption_type = 2, or use md5 in pg_hba.conf');
  }
  const algorithm = request.code === AUTH_SM3 ? 'sm3' : 'sha256';
  if (request.iterations) {
    return clientProof(deriveKeys(text, request.salt, request.iterations, algorithm), request.token);
  }
  // Protocol 3.0: no iteration count, but a server signature to check.
  for (const iterations of ITERATION_GUESSES) {
    const keys = deriveKeys(text, request.salt, iterations, algorithm);
    if (!request.serverSignature) return clientProof(keys, request.token);
    if (crypto.timingSafeEqual(Buffer.from(serverSignature(keys, request.token)), Buffer.from(request.serverSignature))) {
      return clientProof(keys, request.token);
    }
  }
  throw denied();
};

module.exports = {
  parseRequest,
  response,
  deriveKeys,
  clientProof,
  serverSignature,
  iterationTail,
  codes: { AUTH_SHA256, AUTH_MD5_SHA256, AUTH_SM3 },
};
