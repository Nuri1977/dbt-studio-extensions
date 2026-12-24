'use strict';
// Code the Sage Intacct config cannot say on its own.
//
// intacctAuth, the OAuth 2.0 client credentials sign-in: Sage's guide sends
// the token request as JSON (POST https://api.intacct.com/ia/api/v1/oauth2/token
// with grant_type, client_id, client_secret and username, the Web Services
// user as "userId@companyId|entityId"), where the engine's
// client_credentials sends a form. The access token (Sage's last 12 hours)
// is kept until a minute before it runs out and shared by every sync with
// the same settings.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://api.intacct.com/ia/api/v1/oauth2/token';
const sessions = new Map();

const usernameOf = (config) => {
  const user = String(config.user_id || '').trim();
  const company = String(config.company_id || '').trim();
  const entity = String(config.entity_id || '').trim();
  return `${user}@${company}${entity ? `|${entity}` : ''}`;
};
const nameOf = (config) => crypto.createHash('sha256').update(`${String(config.client_id).trim()}|${String(config.client_secret).trim()}|${usernameOf(config)}`).digest('hex').slice(0, 32);

const refused = (detail, status) => {
  const out = new Error(`Sage Intacct refused the sign-in${detail ? `: ${detail}` : ''}. Check the client ID and secret, the Web Services user, the company ID, and that the app is an authorized client application of the company.`);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

const detailOf = (body) => {
  if (!body || typeof body !== 'object') return '';
  const err = body['ia::result'] && body['ia::result']['ia::error'];
  return body.error_description || body.error || (err && (err.message || err.code)) || '';
};

// auth hook: { headers } with a Bearer access token.
const intacctAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  let res;
  try {
    res = await http.request({
      method: 'POST',
      url: TOKEN_URL,
      json: { grant_type: 'client_credentials', client_id: String(config.client_id).trim(), client_secret: String(config.client_secret).trim(), username: usernameOf(config) },
      retries: 2,
      errorText: (status, body) => detailOf(body),
    });
  } catch (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) throw refused(detailOf(error.body), error.status);
    throw error;
  }
  const body = res.body || {};
  if (!body.access_token) throw refused('no access token in the answer', res.status);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// Not a hook: tests forget access tokens.
const forgetAccessTokens = () => sessions.clear();

module.exports = { intacctAuth, forgetAccessTokens };
