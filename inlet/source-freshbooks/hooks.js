'use strict';
// Code the FreshBooks config cannot say on its own.
//
// freshbooksAuth, the OAuth sign-in: an access token from FreshBooks
// (POST https://api.freshbooks.com/auth/oauth/token with
// grant_type=refresh_token, the refresh token, the app's client ID and
// secret and its redirect URI), kept until a minute before it runs out
// (FreshBooks gives 12 hours, and says to read the expiry from the answer).
// FreshBooks' refresh tokens are one-time-use: each answer carries a new
// refresh_token and the old one stops working at once. This hook keeps the
// newest in Studio's keystore (in memory when there is none), under a name
// made from the client ID and the refresh token the user pasted, and uses it
// next time, so the next sync still signs in. The engine's oauth_refresh
// would drop the new token, which is why this is a hook. Pasting a new
// refresh token starts again from that one.
//
// eastern() and utc(), template functions for times: FreshBooks' own SDK
// documents that, for historical reasons, the accounting resources give
// date-times without a zone in US/Eastern time ('2021-04-16 10:31:59' is
// 14:31:59 UTC). eastern() reads such a time in America/New_York (with its
// daylight saving time) and gives ISO time in UTC; utc() reads a time
// without a zone as UTC (projects and the other newer services, whose
// filters are documented in UTC). A time that names its zone is read as it
// is by both.
//
// membershipProblem() and businessName(), template functions for Test
// source: they compare the account ID and business ID in the settings with
// the business memberships of the signed-in user (GET
// /auth/api/v1/users/me) and list the right ones when they do not match.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://api.freshbooks.com/auth/oauth/token';

let keystore = null;
const memory = new Map(); // newest refresh tokens when there is no keystore
const sessions = new Map(); // access tokens, by the same name

const nameOf = (config) => `inlet-freshbooks-${crypto.createHash('sha256').update(`${String(config.client_id || '').trim()}|${String(config.refresh_token || '').trim()}`).digest('hex').slice(0, 32)}`;

const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = String(body.error_description || body.error || '').trim().replace(/\.$/, '');
  const out = new Error(`FreshBooks refused the sign-in${detail ? `: ${detail}` : ` (${error.status})`}. Check the client ID, secret and redirect URI, or authorize the app again and paste the new refresh token (FreshBooks refresh tokens work once).`);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, config, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    json: {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: String(config.client_id).trim(),
      client_secret: String(config.client_secret).trim(),
      redirect_uri: String(config.redirect_uri).trim(),
    },
    headers: { accept: 'application/json' },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token.
const freshbooksAuth = async (scope, { http }) => {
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
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 43200) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// Times.
const NAIVE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(\.\d+)?$/;
const ZONED = /(Z|[+-]\d{2}:?\d{2})$/i;

const nyParts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
// How far New York's clock is from UTC at a moment, in milliseconds (-5 or -4 hours).
const nyOffset = (t) => {
  const p = Object.fromEntries(nyParts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second)) - Math.floor(t / 1000) * 1000;
};

const read = (value, inZone) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text || text.startsWith('0000-00-00')) return null;
  if (ZONED.test(text)) {
    const t = Date.parse(text);
    return Number.isFinite(t) ? new Date(t).toISOString() : text;
  }
  const m = NAIVE.exec(text);
  if (!m) return text;
  const ms = m[7] ? Math.round(Number(m[7]) * 1000) : 0;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0), ms);
  if (!inZone) return new Date(wall).toISOString();
  // The UTC moment whose New York clock reads `wall` (checked twice for the
  // hour around a daylight saving change).
  let t = wall - nyOffset(wall);
  t = wall - nyOffset(t);
  return new Date(t).toISOString();
};

// '2021-04-16 10:31:59' (US/Eastern) -> '2021-04-16T14:31:59.000Z'.
const eastern = (value) => read(value, true);
// '2017-07-12T15:00:53' (UTC) -> '2017-07-12T15:00:53.000Z'.
const utc = (value) => read(value, false);

// Test source: the signed-in user's businesses.
const list = (memberships) =>
  (Array.isArray(memberships) ? memberships : [])
    .map((m) => (m && m.business) || {})
    .filter((b) => b.id !== undefined && b.id !== null);

const describe = (memberships) => {
  const all = list(memberships);
  if (!all.length) return 'this sign-in has no FreshBooks business';
  return all.map((b) => `${b.name || 'unnamed'} (account ID ${b.account_id || 'none'}, business ID ${b.id})`).join('; ');
};

// A message when the settings' IDs are missing or are not a business of
// this sign-in; null when they are fine.
const membershipProblem = (memberships, account, business) => {
  const all = list(memberships);
  const a = account ? String(account) : '';
  const b = business ? String(business) : '';
  if (!a && !b) return `Type the account ID (for invoices, clients and the other accounting records) and the business ID (for projects, time entries, team members and services). This sign-in's businesses: ${describe(memberships)}.`;
  if (a && !all.some((x) => String(x.account_id || '') === a)) return `Account ID ${a} is not one of this sign-in's businesses: ${describe(memberships)}.`;
  if (b && !all.some((x) => String(x.id) === b)) return `Business ID ${b} is not one of this sign-in's businesses: ${describe(memberships)}.`;
  if (a && b && !all.some((x) => String(x.account_id || '') === a && String(x.id) === b)) return `Account ID ${a} and business ID ${b} belong to different businesses: ${describe(memberships)}.`;
  return null;
};

const businessName = (memberships, account, business) => {
  const found = list(memberships).find((x) => (account && String(x.account_id || '') === String(account)) || (business && String(x.id) === String(business)));
  return found ? found.name || 'unnamed' : '';
};

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { freshbooksAuth, eastern, utc, membershipProblem, businessName, useKeystore, forgetAccessTokens, nameOf };
