'use strict';
// Code the Constant Contact config cannot say on its own.
//
// constantContactAuth, the OAuth sign-in: Constant Contact's token endpoint
// (https://authz.constantcontact.com/oauth2/default/v1/token) takes
// grant_type=refresh_token with the application's API key and client secret
// as HTTP Basic sign-in (or, for an application that uses the PKCE flow and
// has no secret, the API key as client_id in the form). An application set
// to rotating refresh tokens gets a new refresh token with every new access
// token, and Constant Contact asks apps to keep the newest one. The engine's
// oauth_refresh keeps neither, so this hook keeps the newest refresh token in
// Studio's keystore (in memory when there is none), under a name made from
// the API key and the refresh token the user pasted, and uses it on the next
// sync; pasting a new refresh token starts again from that one. Constant
// Contact rate-limits the token endpoint and asks apps not to refresh before
// every request, so the access token is kept and reused until shortly before
// it runs out (expires_in).
//
// ccNext(href, path), the next page: Constant Contact's lists give the next
// page as _links.next.href, a path that starts with /v3/ for most lists but,
// as its reference shows for tags and segments, can be an internal path
// (/contacts-service/v3/accounts/{id}/contact_tags?cursor=...,
// /v1/accounts/{id}/segments/?next=...). ccNext keeps a /v3/ path as it is
// and otherwise puts the link's query (the cursor) on the list's own public
// path, relative to https://api.cc.email/v3.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://authz.constantcontact.com/oauth2/default/v1/token';

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const trim = (v) => String(v === null || v === undefined ? '' : v).trim();
const nameOf = (config) => `inlet-constant-contact-${crypto.createHash('sha256').update(`${trim(config.client_id)}|${trim(config.refresh_token)}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = String(body.error_description || body.error || '').replace(/\.+$/, '');
  const out = new Error(`Constant Contact refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the API key and client secret, or authorize the application again (with the offline_access scope) and paste the new refresh token.`);
  out.status = error.status;
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) => {
  const id = trim(config.client_id);
  const secret = trim(config.client_secret);
  return http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: { grant_type: 'refresh_token', refresh_token: refreshToken, ...(secret ? {} : { client_id: id }) },
    headers: { accept: 'application/json', ...(secret ? { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` } : {}) },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });
};

// auth hook: { headers } with a Bearer access token.
const constantContactAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = nameOf(config);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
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
  if (body.refresh_token && body.refresh_token !== newest) await store(name, body.refresh_token);
  const lasts = Number(body.expires_in) > 0 ? Number(body.expires_in) : 28800;
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, lasts - 300) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// The next page's address, relative to https://api.cc.email/v3, or null
// when there is none.
const ccNext = (href, path) => {
  if (href === null || href === undefined || href === '') return null;
  const text = String(href);
  if (/^https?:\/\//i.test(text) || text.startsWith('/v3/')) return text;
  const q = text.indexOf('?');
  if (q < 0) return null;
  const query = text.slice(q + 1);
  if (!query) return null;
  return `${String(path || '').replace(/^\/+/, '')}?${query}`;
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { constantContactAuth, ccNext, useKeystore, forgetAccessTokens, nameOf };
