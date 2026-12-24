'use strict';
// Code the Yotpo config cannot say on its own.
//
// yotpoAuth, the sign-in: Yotpo's API (v1) takes no key on its own; a POST to
// /oauth/token with the app key and secret key gives a token that every call
// sends as the utoken query parameter. Tokens are kept for 12 hours (shared by
// every sync with the same keys) and then asked for again.

const crypto = require('node:crypto');

const tokens = new Map();
const TOKEN_URL = 'https://api.yotpo.com/oauth/token';

const refused = (detail) => {
  const out = new Error(`Yotpo refused the app key and secret key${detail ? ` (${detail})` : ''}. Check both in Settings → General Settings → API credentials.`);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

const detailOf = (body) => (body && (body.error_description || body.error || (body.status && body.status.message))) || '';

const yotpoAuth = async (scope, { http }) => {
  const app = String(scope.config.app_key || '').trim();
  const secret = String(scope.config.secret_key || '').trim();
  const name = crypto.createHash('sha256').update(`${app}|${secret}`).digest('hex').slice(0, 32);
  let token = tokens.get(name);
  if (!token || Date.now() > token.until) {
    let res;
    try {
      res = await http.request({ method: 'POST', url: TOKEN_URL, json: { client_id: app, client_secret: secret, grant_type: 'client_credentials' }, retries: 2, errorText: (status, body) => detailOf(body) });
    } catch (error) {
      if (error.status === 400 || error.status === 401 || error.status === 403) throw refused(detailOf(error.body));
      throw error;
    }
    if (!res.body || !res.body.access_token) throw refused('no token in the answer');
    token = { value: res.body.access_token, until: Date.now() + 12 * 3600 * 1000 };
    tokens.set(name, token);
  }
  return { query: { utoken: token.value } };
};

// Not a hook: tests forget tokens.
const forgetTokens = () => tokens.clear();

module.exports = { yotpoAuth, forgetTokens };
