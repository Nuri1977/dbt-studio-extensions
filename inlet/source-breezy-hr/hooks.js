'use strict';
// Code the Breezy HR config cannot say on its own.
//
// breezySignIn: Breezy's API v3 has no API keys. A Breezy user's email and
// password are sent to POST /v3/signin, which answers an access token; the
// token goes in the Authorization header as it is (no "Bearer"). It is kept
// for the session (at most a day) and shared by every sync with the same
// settings, so each sync does not sign in again.

const crypto = require('node:crypto');

const BASE = 'https://api.breezy.hr/v3';
const sessions = new Map(); // access tokens, by settings

const refused = (detail, status) => {
  const out = new Error(`Breezy HR refused the sign-in${detail ? ` (${detail})` : ''}. Check the email and password of the Breezy user.`);
  out.status = status;
  out.failureType = 'config_error';
  return out;
};

const breezySignIn = async (scope, { http }) => {
  const email = String(scope.config.email ?? '').trim();
  const password = String(scope.config.password ?? '');
  const name = crypto.createHash('sha256').update(`${email}|${password}`).digest('hex').slice(0, 32);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: session.token } };
  let res;
  try {
    res = await http.request({ method: 'POST', url: `${BASE}/signin`, json: { email, password }, retries: 2, errorText: (status, body) => (body && (body.error || body.message)) || '' });
  } catch (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) throw refused(error.body && (error.body.error || error.body.message), error.status);
    throw error;
  }
  const token = res.body && res.body.access_token;
  if (!token) throw refused('no access token in the answer', res.status);
  sessions.set(name, { token, until: Date.now() + 23 * 3600 * 1000 });
  return { headers: { authorization: token } };
};

// Not a hook: tests forget access tokens.
const forgetAccessTokens = () => sessions.clear();

module.exports = { breezySignIn, forgetAccessTokens };
