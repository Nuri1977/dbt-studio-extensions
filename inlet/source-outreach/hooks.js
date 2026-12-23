'use strict';
// Code the Outreach config cannot say on its own.
//
// outreachAuth, the OAuth sign-in: Outreach's token endpoint
// (https://api.outreach.io/oauth/token) takes the client ID and secret in the
// form and gives a new refresh token with every new access token; Outreach
// asks apps to use only the newest one and not to keep the old ones. The
// engine's oauth_refresh keeps neither, so this hook keeps the newest refresh
// token in Studio's keystore (in memory when there is none), under a name
// made from the client ID and the refresh token the user pasted, and uses it
// on the next sync. Pasting a new refresh token starts again from that one.
// Access tokens last two hours and Outreach gives a user one at most once a
// minute, so the access token is kept and reused until shortly before it
// runs out.
//
// outreachCustomFields gathers the custom1 … custom150 attributes that have a
// value into one object, for a JSON column.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://api.outreach.io/oauth/token';

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const trim = (v) => String(v === null || v === undefined ? '' : v).trim();
const nameOf = (config) => `inlet-outreach-${crypto.createHash('sha256').update(`${trim(config.client_id)}|${trim(config.refresh_token)}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = body.error_description || body.error || '';
  const out = new Error(`Outreach refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the client ID and secret, or authorize the app again and paste the new refresh token (a refresh token stops working after 14 days unused).`);
  out.status = error.status;
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: {
      client_id: trim(config.client_id),
      client_secret: trim(config.client_secret),
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      ...(trim(config.redirect_uri) ? { redirect_uri: trim(config.redirect_uri) } : {}),
    },
    headers: { accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token.
const outreachAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  const pasted = trim(config.refresh_token);
  const newest = (await stored(name)) || pasted;
  let res;
  try {
    res = await exchange(http, config, newest);
  } catch (error) {
    if (error.status !== 400 && error.status !== 401) throw error;
    // A kept token that no longer works: try the pasted one once.
    if (newest === pasted) throw refused(error);
    try {
      res = await exchange(http, config, pasted);
    } catch (again) {
      if (again.status === 400 || again.status === 401) throw refused(again);
      throw again;
    }
  }
  const body = res.body || {};
  if (!body.access_token) throw refused({ status: res.status, body: { error: 'no access token in the answer' } });
  if (body.refresh_token && body.refresh_token !== newest) await store(name, body.refresh_token);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 7200) - 120) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// { custom1: '…', custom7: '…' } from a record's attributes, or null when
// none has a value.
const outreachCustomFields = (attributes) => {
  if (!attributes || typeof attributes !== 'object') return null;
  const out = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (/^custom\d+$/.test(key) && value !== null && value !== undefined && value !== '') out[key] = value;
  }
  return Object.keys(out).length ? out : null;
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { outreachAuth, outreachCustomFields, useKeystore, forgetAccessTokens, nameOf };
