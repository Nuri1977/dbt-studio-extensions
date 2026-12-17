// openGauss's own password logins (vendor/opengauss-auth.js) and the hooks
// that put them into the bundled pg driver (vendor/pg.js).
//
// The vectors were read from an openGauss 7.0.0-RC3 server (Docker), for test
// users whose password is Studio@2026: the stored password from pg_authid,
// and the authentication request it sent at protocol 3.0. The tests check the
// client's answer the way the server does.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');

const auth = require('../vendor/opengauss-auth.js');

const PASSWORD = 'Studio@2026';

// pg_authid.rolpassword: method, salt, server key, stored key, iteration tail.
const STORED = {
  sha256:
    'sha2560867ac9a422bf2a91fe2db48e443d18414da0169a2a4a62864f1f9be1cbbc4ae86fe78a59334b16de35533758bd5e445c9569bde92e2867d5178deb9c82e73f9ef51b63a2bc7b03246bacd415c4664ea341bb82c3d75ee21f3854c29511c7b7aecdfecefade',
  sm3:
    'sm342b614b697411ef629abfa5c0d84f34741864bc065a8d02a5f3ba087f4a7d2d756f43dccf11928a9af8639c25f2436f302fcc2e4b64ff84cc0f3737ba1c583c3a2c2f0a3ceb59c28bc2f97de1b6ce1564e47acbb7a03d9a6257ce8c871d603c4ecdfecefade',
  md5hba:
    'sha256206bf22dfe3b76b004982d946225909ab9082940ea2cb4de7636dd96c2591feba7530e2102e2c0cb55250ddf144d73b66e08d2ab8c30766760f740c5d6d4f703c2a685f81f5ae7eae1ec372ac1a937e5904938c6f86231ef4eeb641bc0e414a4ecdfecefade',
};

// What follows the int32 code in the server's request, as hex.
const REQUEST = {
  // code 10: method 2, salt, token, server signature
  sha256:
    '0000000230383637616339613432326266326139316665326462343865343433643138343134646130313639613261346136323836346631663962653163626263346165643536626466303836346164666438366564616631616238373464383363353331653330303235666463663561363530366564396632373531646663396333316339333236363532',
  // code 13: method 3
  sm3:
    '0000000334326236313462363937343131656636323961626661356330643834663334373431383634626330363561386430326135663362613038376634613764326437396362306236373064333935396135663365356330663464326130336330653666343762333565663737373632333032363636656235623162303033346463373438643865396539',
  // code 11: salt, md5 salt
  md5hba: '3230366266323264666533623736623030343938326439343632323539303961623930383239343065613263623464653736333664643936633235393166656211e357b1',
};

const split = (stored) => {
  const m = /^(sha256|sm3)([0-9a-f]{64})([0-9a-f]{64})([0-9a-f]{64})([a-z]+)$/.exec(stored);
  return { kind: m[1], salt: m[2], serverKey: m[3], storedKey: m[4], tail: m[5] };
};

// The server's check of a proof: ClientKey = proof XOR HMAC(StoredKey,
// token); the hash of ClientKey must be the stored key.
const serverAccepts = (stored, token, proofHex) => {
  const { kind, storedKey } = split(stored);
  const mac = crypto.createHmac('sha256', Buffer.from(storedKey, 'hex')).update(Buffer.from(token, 'hex')).digest();
  const proof = Buffer.from(proofHex, 'hex');
  const clientKey = Buffer.from(proof.map((byte, i) => byte ^ mac[i]));
  return crypto.createHash(kind === 'sm3' ? 'sm3' : 'sha256').update(clientKey).digest('hex') === storedKey;
};

test('reads openGauss SHA256 and SM3 requests, with the server signature', () => {
  const sha = auth.parseRequest(10, Buffer.from(REQUEST.sha256, 'hex'));
  assert.equal(sha.name, 'authenticationOpenGauss');
  assert.equal(sha.method, 2);
  assert.equal(sha.salt, split(STORED.sha256).salt);
  assert.equal(sha.token, 'd56bdf08');
  assert.equal(sha.serverSignature.length, 64);
  assert.equal(sha.iterations, null);
  const sm3 = auth.parseRequest(13, Buffer.from(REQUEST.sm3, 'hex'));
  assert.equal(sm3.method, 3);
  assert.equal(sm3.salt, split(STORED.sm3).salt);
});

test('leaves PostgreSQL SASL messages to the driver', () => {
  assert.equal(auth.parseRequest(10, Buffer.from('SCRAM-SHA-256\0SCRAM-SHA-256-PLUS\0\0')), null);
  assert.equal(auth.parseRequest(11, Buffer.from('r=abc,s=QSXCR+Q6sek8bf92,i=4096')), null);
  assert.equal(auth.parseRequest(12, Buffer.from('v=abc')), null);
  assert.equal(auth.parseRequest(5, Buffer.from([1, 2, 3, 4])), null);
  assert.equal(auth.parseRequest(10, Buffer.from([0, 0, 0, 9, 1])), null);
  assert.equal(auth.parseRequest(10, 'not a buffer'), null);
});

test('answers a SHA256 request with a proof the server accepts', () => {
  const request = auth.parseRequest(10, Buffer.from(REQUEST.sha256, 'hex'));
  const proof = auth.response(request, 'og_sha256', PASSWORD);
  assert.match(proof, /^[0-9a-f]{64}$/);
  assert.equal(serverAccepts(STORED.sha256, request.token, proof), true);
});

test('answers an SM3 request with a proof the server accepts', () => {
  const request = auth.parseRequest(13, Buffer.from(REQUEST.sm3, 'hex'));
  const proof = auth.response(request, 'og_sm3', PASSWORD);
  assert.equal(serverAccepts(STORED.sm3, request.token, proof), true);
});

test('derives the keys openGauss stores (10000 iterations)', () => {
  const sha = split(STORED.sha256);
  const keys = auth.deriveKeys(PASSWORD, sha.salt, 10000, 'sha256');
  assert.equal(keys.serverKey.toString('hex'), sha.serverKey);
  assert.equal(keys.storedKey.toString('hex'), sha.storedKey);
  const sm3 = split(STORED.sm3);
  const sm3Keys = auth.deriveKeys(PASSWORD, sm3.salt, 10000, 'sm3');
  assert.equal(sm3Keys.serverKey.toString('hex'), sm3.serverKey);
  assert.equal(sm3Keys.storedKey.toString('hex'), sm3.storedKey);
});

test('a wrong password fails on the server signature, before any answer is sent', () => {
  const request = auth.parseRequest(10, Buffer.from(REQUEST.sha256, 'hex'));
  assert.throws(() => auth.response(request, 'og_sha256', 'Wrong@2026'), /Invalid username\/password, login denied/);
  assert.throws(() => auth.response(request, 'og_sha256', null), /none is set/);
});

test('answers MD5_SHA256 (md5 in pg_hba.conf, password stored as sha256)', () => {
  const request = auth.parseRequest(11, Buffer.from(REQUEST.md5hba, 'hex'));
  assert.equal(request.salt, split(STORED.md5hba).salt);
  assert.equal(request.md5Salt.toString('hex'), '11e357b1');
  // The server compares md5(stored text without "sha256" + md5 salt).
  const expected = `md5${crypto.createHash('md5').update(STORED.md5hba.slice(6)).update(request.md5Salt).digest('hex')}`;
  assert.equal(auth.response(request, 'og_md5hba', PASSWORD), expected);
});

test('writes the iteration count the way openGauss stores it', () => {
  assert.equal(auth.iterationTail(10000), 'ecdfecefade');
  assert.equal(auth.iterationTail(2048), 'mgdhdcefade');
  assert.equal(auth.iterationTail(20000), 'ecdffcefade');
  assert.equal(auth.iterationTail(12345), 'jgghecefade');
  assert.equal(auth.iterationTail(99999), 'nlmomcefade');
});

test('takes the iteration count when the server sends it (protocol 3.51)', () => {
  const sha = split(STORED.sha256);
  const payload = Buffer.concat([
    Buffer.from([0, 0, 0, 2]),
    Buffer.from(sha.salt + 'd56bdf08', 'latin1'),
    Buffer.from([0, 0, 0x27, 0x10]),
  ]);
  const request = auth.parseRequest(10, payload);
  assert.equal(request.iterations, 10000);
  assert.equal(request.serverSignature, null);
  assert.equal(serverAccepts(STORED.sha256, 'd56bdf08', auth.response(request, 'u', PASSWORD)), true);
});

// ------------------------------------ the bundled driver, end to end

// A stand-in openGauss server: it asks for a SHA256 login the way openGauss
// does at protocol 3.0, checks the proof, then answers one query.
const fakeServer = (password) =>
  new Promise((resolve) => {
    const salt = crypto.randomBytes(32).toString('hex');
    const keys = auth.deriveKeys(password, salt, 10000, 'sha256');
    const seen = { proofs: 0 };
    const message = (type, body) => {
      const head = Buffer.alloc(5);
      head.write(type, 0, 'latin1');
      head.writeInt32BE(body.length + 4, 1);
      return Buffer.concat([head, body]);
    };
    const int32 = (n) => {
      const b = Buffer.alloc(4);
      b.writeInt32BE(n);
      return b;
    };
    const server = net.createServer((socket) => {
      let buffer = Buffer.alloc(0);
      let started = false;
      const token = crypto.randomBytes(4).toString('hex');
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!started) {
          if (buffer.length < 4 || buffer.length < buffer.readInt32BE(0)) return;
          buffer = buffer.subarray(buffer.readInt32BE(0));
          started = true;
          const signature = auth.serverSignature(keys, token);
          socket.write(message('R', Buffer.concat([int32(10), int32(2), Buffer.from(salt + token + signature, 'latin1')])));
        }
        while (buffer.length >= 5 && buffer.length >= 1 + buffer.readInt32BE(1)) {
          const type = String.fromCharCode(buffer[0]);
          const body = buffer.subarray(5, 1 + buffer.readInt32BE(1));
          buffer = buffer.subarray(1 + buffer.readInt32BE(1));
          if (type === 'p') {
            seen.proofs += 1;
            const proof = body.subarray(0, body.length - 1).toString('latin1');
            const mac = crypto.createHmac('sha256', keys.storedKey).update(Buffer.from(token, 'hex')).digest();
            const clientKey = Buffer.from(Buffer.from(proof, 'hex').map((byte, i) => byte ^ mac[i]));
            if (crypto.createHash('sha256').update(clientKey).digest().equals(keys.storedKey)) {
              socket.write(Buffer.concat([message('R', int32(0)), message('K', Buffer.concat([int32(7), int32(9)])), message('Z', Buffer.from('I'))]));
            } else {
              socket.write(message('E', Buffer.from('SFATAL\0C28P01\0MInvalid username/password,login denied.\0\0')));
              socket.end();
            }
          } else if (type === 'Q') {
            const field = Buffer.concat([Buffer.from('ok\0'), int32(0), Buffer.from([0, 0]), int32(23), Buffer.from([0, 4]), int32(-1), Buffer.from([0, 0])]);
            const row = Buffer.concat([Buffer.from([0, 1]), int32(1), Buffer.from('1')]);
            socket.write(
              Buffer.concat([
                message('T', Buffer.concat([Buffer.from([0, 1]), field])),
                message('D', row),
                message('C', Buffer.from('SELECT 1\0')),
                message('Z', Buffer.from('I')),
              ]),
            );
          } else if (type === 'X') {
            socket.end();
          }
        }
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }));
  });

test('the bundled pg logs in to openGauss with SHA256 and runs a query', async () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  const { server, port, seen } = await fakeServer(PASSWORD);
  try {
    const client = new pg.Client({ host: '127.0.0.1', port, user: 'studio', password: PASSWORD, database: 'postgres' });
    await client.connect();
    const result = await client.query('SELECT 1 AS ok');
    assert.deepEqual(result.rows, [{ ok: 1 }]);
    assert.equal(seen.proofs, 1);
    await client.end();
  } finally {
    server.close();
  }
});

test('the bundled pg refuses a wrong password without sending a proof', async () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  const { server, port, seen } = await fakeServer(PASSWORD);
  try {
    const client = new pg.Client({ host: '127.0.0.1', port, user: 'studio', password: 'nope', database: 'postgres' });
    await assert.rejects(client.connect(), /Invalid username\/password, login denied/);
    assert.equal(seen.proofs, 0);
    client.end().catch(() => {});
  } finally {
    server.close();
  }
});
