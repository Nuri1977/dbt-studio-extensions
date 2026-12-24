'use strict';
// Code the Gusto config cannot say on its own.
//
// gustoAuth, the OAuth sign-in: an access token from Gusto
// (POST <host>/oauth/token with a JSON body: grant_type=refresh_token, the
// refresh token, the app's client ID and secret, and the redirect URI when
// one is set), kept until a minute before it runs out (Gusto's tokens last
// two hours). Gusto lets each refresh token be used once: the answer carries
// a new refresh_token, and the old one is revoked as soon as the new access
// token is used. So this hook keeps the new refresh token in Studio's
// keystore (in memory when there is none) BEFORE the access token is used,
// under a name made from the environment, the client ID and the refresh token
// the user pasted, and uses it next time. The engine's oauth_refresh would
// drop the replaced token, which is why this is a hook. Two requests that
// need a token at the same moment share one refresh, since a second refresh
// with the same token would be refused. Pasting a new refresh token starts
// again from that one.
//
// findCompany (the config's dynamicStreams hook; it adds no streams): when
// the Company UUID setting is empty, asks GET /v1/token_info which company
// the token was issued for and keeps its UUID for this config, so the
// streams' paths can use it through gustoCompany(config). Discover and every
// sync list the streams first, so the UUID is known before the first read.

const crypto = require('node:crypto');

const HOSTS = { production: 'https://api.gusto.com', demo: 'https://api.gusto-demo.com' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name
const pending = new Map(); // refreshes on the way, by the same name
const companies = new Map(); // company UUIDs from token_info, by config

const trim = (v) => String(v ?? '').trim();
const envOf = (config) => (config.environment === 'demo' ? 'demo' : 'production');
const hostOf = (config) => HOSTS[envOf(config)];
const nameOf = (config) => `inlet-gusto-${crypto.createHash('sha256').update(`${envOf(config)}|${trim(config.client_id)}|${trim(config.refresh_token)}`).digest('hex').slice(0, 32)}`;
const configKey = (config) => crypto.createHash('sha256').update(`${envOf(config)}|${config.auth_type || 'oauth'}|${trim(config.client_id)}|${trim(config.refresh_token)}|${trim(config.access_token)}`).digest('hex');

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const configError = (text) => {
  const out = new Error(text);
  out.failureType = 'config_error';
  return out;
};

const refused = (error) => {
  const body = error.body || {};
  const detail = String(body.error_description || body.error || (Array.isArray(body.errors) && body.errors[0] && body.errors[0].message) || '').replace(/\.$/, '');
  // No status on purpose: the check's messages for API answers do not apply.
  return configError(`Gusto refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the client ID and secret and the environment, or connect the app to the company again and paste the new refresh token.`);
};

const exchange = (http, config, refreshToken) =>
  http.request({
    method: 'POST',
    url: `${hostOf(config)}/oauth/token`,
    json: {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: trim(config.client_id),
      client_secret: trim(config.client_secret),
      ...(trim(config.redirect_uri) ? { redirect_uri: trim(config.redirect_uri) } : {}),
    },
    headers: { accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

const refresh = async (http, config, name) => {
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
  // Kept before the access token is used: using it revokes the old refresh token.
  if (body.refresh_token && body.refresh_token !== newest) await store(name, body.refresh_token);
  const session = { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 7200) - 60) * 1000 };
  sessions.set(name, session);
  return session;
};

// auth hook: { headers } with a Bearer access token.
const gustoAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  let session = sessions.get(name);
  if (!session || Date.now() >= session.until) {
    if (!pending.has(name)) pending.set(name, refresh(http, config, name).finally(() => pending.delete(name)));
    session = await pending.get(name);
  }
  return { headers: { authorization: `Bearer ${session.token}` } };
};

// dynamicStreams hook: finds the token's company; adds no streams.
const findCompany = async (config, { send }) => {
  if (trim(config.company_id)) return [];
  const res = await send({ path: '/v1/token_info' });
  const resource = (res.body && res.body.resource) || {};
  const uuid = trim(resource.uuid).toLowerCase();
  if (resource.type !== 'Company' || !UUID.test(uuid)) throw configError(`This Gusto token is not for one company (it is for ${resource.type || 'no resource'}): type the company UUID to read.`);
  companies.set(configKey(config), uuid);
  return [];
};

// Template function: the company in the streams' paths.
const gustoCompany = (config) => {
  const set = trim(config && config.company_id).toLowerCase();
  if (set) return set;
  const found = companies.get(configKey(config || {}));
  if (!found) throw configError('The Gusto company is not known yet: type the company UUID, or list the streams first so the source can ask Gusto which company the token is for.');
  return found;
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();
const forgetCompanies = () => companies.clear();

module.exports = { gustoAuth, findCompany, gustoCompany, useKeystore, forgetAccessTokens, forgetCompanies, nameOf };
