'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const http = require('../lib/http');
const { startApi, redirect } = require('./support/apiServer');

test('http: retries a 429 after Retry-After, then returns the JSON', async () => {
  let calls = 0;
  const api = await startApi(() => {
    calls += 1;
    return calls < 3 ? { status: 429, json: { error: 'slow down' }, headers: { 'retry-after': '0' } } : { json: { ok: true } };
  });
  try {
    const res = await http.request({ url: `${api.origin}/x`, query: { a: 1, b: [2, 3], c: undefined } });
    assert.deepEqual(res.body, { ok: true });
    assert.equal(calls, 3);
    assert.equal(api.requests[0].query.getAll('b').join(','), '2,3');
    assert.equal(api.requests[0].query.has('c'), false);
  } finally {
    await api.close();
  }
});

test('http: a 401 is a config error with the API message, not retried', async () => {
  const api = await startApi(() => ({ status: 401, json: { error: { message: 'bad key' } } }));
  try {
    await assert.rejects(
      http.request({ url: `${api.origin}/x`, errorText: (s, b) => b.error.message }),
      (e) => e.status === 401 && e.failureType === 'config_error' && /answered 401: bad key/.test(e.message),
    );
    assert.equal(api.requests.length, 1);
  } finally {
    await api.close();
  }
});

test('http: INLET_HTTP_REDIRECT sends a real origin to a local server', async () => {
  const api = await startApi((req) => ({ json: { path: req.path, auth: req.headers.authorization } }));
  try {
    redirect({ 'https://api.example.com': api });
    const res = await http.request({ url: 'https://api.example.com/v1/things?x=1', headers: { authorization: 'Bearer t' } });
    assert.deepEqual(res.body, { path: '/v1/things', auth: 'Bearer t' });
    assert.equal(http.resolveUrl('https://other.example.com/a'), 'https://other.example.com/a');
  } finally {
    delete process.env.INLET_HTTP_REDIRECT;
    await api.close();
  }
});

test('http: refresh token auth keeps the token until it runs out', async () => {
  let issued = 0;
  const api = await startApi((req) => {
    if (req.body.refresh_token !== 'r1') return { status: 400, json: { error: 'invalid_grant', error_description: 'expired or revoked' } };
    issued += 1;
    return { json: { access_token: `a${issued}`, expires_in: 3600 } };
  });
  try {
    const get = http.refreshTokenAuth({ tokenUrl: `${api.origin}/token`, clientId: 'c', clientSecret: 's', refreshToken: 'r1' });
    assert.equal(await get(), 'a1');
    assert.equal(await get(), 'a1');
    get.reset();
    assert.equal(await get(), 'a2');
    assert.equal(api.requests[0].body.grant_type, 'refresh_token');
    const bad = http.refreshTokenAuth({ tokenUrl: `${api.origin}/token`, clientId: 'c', clientSecret: 's', refreshToken: 'nope' });
    await assert.rejects(bad(), (e) => e.failureType === 'config_error' && /expired or revoked/.test(e.message));
  } finally {
    await api.close();
  }
});

test('http: a service account assertion is a JWT signed with the key', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwt = http.serviceAccountAssertion({ clientEmail: 'sa@p.iam.gserviceaccount.com', privateKey: pem, scopes: ['s1', 's2'], now: 1700000000000 });
  const [h, c, sig] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
  assert.deepEqual(claims, { iss: 'sa@p.iam.gserviceaccount.com', scope: 's1 s2', aud: 'https://oauth2.googleapis.com/token', iat: 1700000000, exp: 1700003600 });
  assert.ok(crypto.createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, 'base64url')));
  assert.throws(() => http.parseServiceAccountKey('{"type":"x"}'), /client_email/);
  assert.throws(() => http.parseServiceAccountKey('not json'), /not valid JSON/);
});

test('http: day windows and the start of an incremental report', () => {
  assert.deepEqual(http.dayWindows('2026-01-30', '2026-02-03', 2), [
    { start: '2026-01-30', end: '2026-01-31' },
    { start: '2026-02-01', end: '2026-02-02' },
    { start: '2026-02-03', end: '2026-02-03' },
  ]);
  assert.equal(http.reportStartDay({ savedDay: '2026-03-10', startDate: '2026-01-01', lookbackDays: 7 }), '2026-03-03');
  assert.equal(http.reportStartDay({ savedDay: '2026-01-03', startDate: '2026-01-01', lookbackDays: 7 }), '2026-01-01');
  assert.equal(http.reportStartDay({ savedDay: null, startDate: '2026-01-01', lookbackDays: 7 }), '2026-01-01');
});
