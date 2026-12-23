'use strict';
// Code the Basecamp config cannot say on its own.
//
// basecampAuth, the OAuth sign-in: an access token from Launchpad
// (POST https://launchpad.37signals.com/authorization/token with
// grant_type=refresh_token, the refresh token and the app's client ID and
// secret), kept until a minute before it runs out (Basecamp's last two
// weeks). Launchpad's answer carries a refresh_token too; when it is a new
// one, this hook keeps it in Studio's keystore (in memory when there is
// none), under a name made from the client ID and the refresh token the user
// pasted, and uses it next time, so a provider that replaces refresh tokens
// does not break the next sync. The engine's oauth_refresh would drop a
// replaced token, which is why this is a hook. Pasting a new refresh token
// starts again from that one.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://launchpad.37signals.com/authorization/token';

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const nameOf = (config) => `inlet-basecamp-${crypto.createHash('sha256').update(`${String(config.client_id || '').trim()}|${String(config.refresh_token || '').trim()}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = body.error_description || body.error || '';
  const out = new Error(`Basecamp (Launchpad) refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the client ID and secret, or connect the app to your Basecamp ID again and paste the new refresh token.`);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: String(config.client_id).trim(), client_secret: String(config.client_secret).trim() },
    headers: { accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token.
const basecampAuth = async (scope, { http }) => {
  const { config } = scope;
  const pasted = String(config.refresh_token || '').trim();
  const name = nameOf(config);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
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
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 1209600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { basecampAuth, useKeystore, forgetAccessTokens, nameOf };
