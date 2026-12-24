'use strict';
// Code the Etsy config cannot say on its own.
//
// etsyAuth, the OAuth sign-in: an access token from Etsy's token endpoint
// (POST https://api.etsy.com/v3/public/oauth/token with
// grant_type=refresh_token, the app's keystring as client_id and the refresh
// token, as a form), kept until a minute before it runs out (Etsy's last an
// hour). Etsy's answer carries a refresh_token too, and Etsy's docs do not
// say whether it is always the same one; when it is a new one, this hook
// keeps it in Studio's keystore (in memory when there is none), under a name
// made from the keystring and the refresh token the user pasted, and uses it
// next time, so a replaced refresh token does not break the next sync. The
// engine's oauth_refresh would drop a replaced token, which is why this is a
// hook. Pasting a new refresh token starts again from that one.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://api.etsy.com/v3/public/oauth/token';

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const keystringOf = (config) => String(config.keystring || '').trim();
const nameOf = (config) => `inlet-etsy-${crypto.createHash('sha256').update(`${keystringOf(config)}|${String(config.refresh_token || '').trim()}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = body.error_description || body.error || '';
  const out = new Error(`Etsy refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the keystring, or connect the app to your Etsy account again and paste the new refresh token (Etsy's refresh tokens last 90 days).`);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: { grant_type: 'refresh_token', client_id: keystringOf(config), refresh_token: refreshToken },
    headers: { accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token (Etsy's access tokens
// start with the user's numeric ID and a period, and are sent as they are).
const etsyAuth = async (scope, { http }) => {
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
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { etsyAuth, useKeystore, forgetAccessTokens, nameOf };
