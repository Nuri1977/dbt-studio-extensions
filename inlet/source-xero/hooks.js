'use strict';
// Code the Xero config cannot say on its own.
//
// xeroAuth, the OAuth sign-in: Xero's token endpoint takes the client ID and
// secret as Basic auth and replaces the refresh token every time it is used
// (the old one stops working soon after). The engine's oauth_refresh keeps
// neither, so this hook keeps the newest refresh token in Studio's keystore
// (in memory when there is none), under a name made from the client ID, the
// tenant and the refresh token the user pasted, and uses it on the next sync.
// Pasting a new refresh token starts again from that one.
//
// xeroDate reads Xero's dates, which come as "/Date(1735689600000+0000)/"
// in JSON answers (and as ISO text in a few fields).

const crypto = require('node:crypto');

const TOKEN_URL = 'https://identity.xero.com/connect/token';

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const nameOf = (config) => `inlet-xero-${crypto.createHash('sha256').update(`${config.client_id}|${String(config.tenant_id || '').trim()}|${config.refresh_token}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = body.error_description || body.error || '';
  const out = new Error(`Xero refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the client ID and secret, or connect the app to the organisation again and paste the new refresh token.`);
  out.status = error.status;
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: { grant_type: 'refresh_token', refresh_token: refreshToken },
    headers: { authorization: `Basic ${Buffer.from(`${String(config.client_id).trim()}:${String(config.client_secret).trim()}`).toString('base64')}`, accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token.
const xeroAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  const newest = (await stored(name)) || config.refresh_token;
  let res;
  try {
    res = await exchange(http, config, newest);
  } catch (error) {
    if (error.status !== 400 && error.status !== 401) throw error;
    // A kept token that no longer works: try the pasted one once.
    if (newest === config.refresh_token) throw refused(error);
    try {
      res = await exchange(http, config, config.refresh_token);
    } catch (again) {
      if (again.status === 400 || again.status === 401) throw refused(again);
      throw again;
    }
  }
  const body = res.body || {};
  if (body.refresh_token && body.refresh_token !== newest) await store(name, body.refresh_token);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 1800) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// "/Date(1735689600000+0000)/" (or ISO text) as ISO time, else null.
const xeroDate = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const m = /\/Date\((-?\d+)([+-]\d{4})?\)\//.exec(String(value));
  if (m) return new Date(Number(m[1])).toISOString();
  const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(String(value)) ? value : `${value}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { xeroAuth, xeroDate, useKeystore, forgetAccessTokens, nameOf };
