'use strict';
// The sign-in of the QuickBooks Online source. Intuit's token endpoint takes
// the client ID and secret as Basic auth, and replaces the refresh token about
// once a day: once a new one has been issued, the old one stops working soon
// after. The engine's oauth_refresh keeps neither, so this hook does it: it
// keeps the newest refresh token in Studio's keystore (in memory when there is
// none), under a name made from the client ID, the company and the refresh
// token the user pasted, and uses it on the next sync. Pasting a new refresh
// token starts again from that one.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const nameOf = (config) => `inlet-quickbooks-${crypto.createHash('sha256').update(`${config.client_id}|${String(config.realm_id).trim()}|${config.refresh_token}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => {
  if (keystore) return (await keystore.getCredential(name)) || null;
  return memory.get(name) || null;
};
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = body.error_description || body.error || '';
  const out = new Error(`QuickBooks refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the client ID and secret, or connect the app to the company again and paste the new refresh token.`);
  out.status = error.status;
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: { grant_type: 'refresh_token', refresh_token: refreshToken },
    headers: { authorization: `Basic ${Buffer.from(`${config.client_id}:${config.client_secret}`).toString('base64')}`, accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token.
const quickbooksAuth = async (scope, { http }) => {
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
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { quickbooksAuth, useKeystore, forgetAccessTokens, nameOf };
