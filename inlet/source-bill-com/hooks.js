'use strict';
// Code the BILL (Bill.com) config cannot say on its own.
//
// billAuth, the sign-in: BILL's API v3 has no tokens; a POST to
// /connect/v3/login with the user name, password, organization ID and the
// developer key starts a session, and every call then sends the sessionId and
// devKey headers. A session ends after 35 minutes without a call; each one is
// used for 10 minutes after it starts (shared by every sync with the same
// settings) and then replaced, so a session that BILL ends early (answered
// "session is invalid", BDC_1109) stops working for 10 minutes at most.

const crypto = require('node:crypto');

const sessions = new Map();

const hostOf = (config) => (config.environment === 'sandbox' ? 'gateway.stage.bill.com' : 'gateway.prod.bill.com');
const nameOf = (config) => crypto.createHash('sha256').update([hostOf(config), config.username, config.organization_id, config.dev_key, config.password].map((v) => String(v || '').trim()).join('|')).digest('hex').slice(0, 32);

const detailOf = (body) => {
  const list = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : [];
  const first = list[0] || {};
  return [first.code, first.message].filter(Boolean).join(': ');
};

const refused = (detail) => {
  const out = new Error(`BILL refused the sign-in${detail ? ` (${detail})` : ''}. Check the user name, password, organization ID and developer key, and that the environment is the one they belong to.`);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

const login = async (config, http) => {
  let res;
  try {
    res = await http.request({
      method: 'POST',
      url: `https://${hostOf(config)}/connect/v3/login`,
      json: { username: String(config.username || '').trim(), password: String(config.password || ''), organizationId: String(config.organization_id || '').trim(), devKey: String(config.dev_key || '').trim() },
      retries: 2,
      errorText: (status, body) => detailOf(body),
    });
  } catch (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) throw refused(detailOf(error.body));
    throw error;
  }
  const body = res.body || {};
  if (!body.sessionId) throw refused('no session in the answer');
  return body.sessionId;
};

// auth hook: { headers } with the session and the developer key.
const billAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  let session = sessions.get(name);
  if (!session || Date.now() > session.until) {
    session = { id: await login(config, http), until: Date.now() + 10 * 60 * 1000 };
    sessions.set(name, session);
  }
  return { headers: { sessionId: session.id, devKey: String(config.dev_key || '').trim() } };
};

// Not a hook: tests forget sessions.
const forgetSessions = () => sessions.clear();

module.exports = { billAuth, forgetSessions };
