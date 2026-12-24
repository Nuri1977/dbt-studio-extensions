'use strict';
// Code the Zoho Desk config cannot say on its own.
//
// zohoDeskAuth, the OAuth sign-in: a Self Client's refresh token is exchanged
// for an access token at the data center's accounts server
// (accounts.zoho.<dc>, accounts.zohocloud.ca in Canada), and the access token
// goes in a "Zoho-oauthtoken" header, not "Bearer". Zoho answers a refused
// refresh token or client with HTTP 200 and {"error": "invalid_code"} (or
// "invalid_client"), which the engine's oauth_refresh would take for a
// success. Zoho also limits how many access tokens one refresh token may get
// in a few minutes, so each one is kept for its hour (less a minute) and
// shared by every sync with the same settings. The refresh token itself does
// not change.

const crypto = require('node:crypto');

const sessions = new Map(); // access tokens, by settings

const trim = (v) => String(v === null || v === undefined ? '' : v).trim();
const nameOf = (config, accounts) => crypto.createHash('sha256').update(`${accounts}|${trim(config.client_id)}|${trim(config.refresh_token)}`).digest('hex').slice(0, 32);

const refused = (detail, status) => {
  const out = new Error(`Zoho refused the sign-in${detail ? `: ${detail}` : ''}. Check the client ID, client secret and refresh token, and that the data center is the one your Zoho account is in.`);
  out.status = status;
  out.failureType = 'config_error';
  return out;
};

// auth hook: { headers } with a Zoho-oauthtoken access token.
const zohoDeskAuth = async (scope, { http }) => {
  const { config, vars } = scope;
  const name = nameOf(config, vars.accounts);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Zoho-oauthtoken ${session.token}` } };
  let res;
  try {
    res = await http.request({
      method: 'POST',
      url: `${vars.accounts}/oauth/v2/token`,
      form: { grant_type: 'refresh_token', client_id: trim(config.client_id), client_secret: trim(config.client_secret), refresh_token: trim(config.refresh_token) },
      retries: 2,
      errorText: (status, body) => (body && (body.error_description || body.error)) || '',
    });
  } catch (error) {
    if (error.status === 400 || error.status === 401) throw refused(error.body && (error.body.error_description || error.body.error), error.status);
    throw error;
  }
  const body = res.body || {};
  if (body.error || !body.access_token) throw refused(body.error || 'no access token in the answer', res.status);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Zoho-oauthtoken ${body.access_token}` } };
};

// Not a hook: tests forget access tokens.
const forgetAccessTokens = () => sessions.clear();

module.exports = { zohoDeskAuth, forgetAccessTokens };
