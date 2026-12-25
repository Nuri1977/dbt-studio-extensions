'use strict';
// Code the Toast config cannot say on its own.
//
// toastAuth, the sign-in: Toast's API takes a Bearer token that a POST to
// /authentication/v1/authentication/login gives for a client ID and secret,
// sent as JSON ({ clientId, clientSecret, userAccessType }), which the core's
// client_credentials sign-in (a form) cannot send. A token is kept until a
// minute before it runs out (Toast's last 24 hours), shared by every sync
// with the same settings.

const crypto = require('node:crypto');

const tokens = new Map();

const hostOf = (config) => (config.environment === 'sandbox' ? 'ws-sandbox-api.eng.toasttab.com' : 'ws-api.toasttab.com');
const nameOf = (config) => crypto.createHash('sha256').update([hostOf(config), config.client_id, config.client_secret].map((v) => String(v || '').trim()).join('|')).digest('hex').slice(0, 32);

const refused = (detail) => {
  const out = new Error(`Toast refused the client ID and secret${detail ? ` (${detail})` : ''}. Check them, and that the environment is the one they belong to.`);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

const login = async (config, http) => {
  let res;
  try {
    res = await http.request({
      method: 'POST',
      url: `https://${hostOf(config)}/authentication/v1/authentication/login`,
      json: { clientId: String(config.client_id || '').trim(), clientSecret: String(config.client_secret || '').trim(), userAccessType: 'TOAST_MACHINE_CLIENT' },
      retries: 2,
      errorText: (status, body) => (body && body.message) || '',
    });
  } catch (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) throw refused(error.body && error.body.message);
    throw error;
  }
  const token = res.body && res.body.token;
  if (!token || !token.accessToken) throw refused('no token in the answer');
  return { value: token.accessToken, until: Date.now() + Math.max(60, Number(token.expiresIn || 3600) - 60) * 1000 };
};

// auth hook: { headers } with the Bearer token.
const toastAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  let token = tokens.get(name);
  if (!token || Date.now() > token.until) {
    token = await login(config, http);
    tokens.set(name, token);
  }
  return { headers: { authorization: `Bearer ${token.value}` } };
};

const forgetTokens = () => tokens.clear();

module.exports = { toastAuth, forgetTokens };
