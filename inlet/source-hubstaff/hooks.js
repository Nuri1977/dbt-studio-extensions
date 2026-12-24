'use strict';
// Code the Hubstaff config cannot say on its own. Written from Hubstaff's own
// API documentation (developer.hubstaff.com).
//
// hubstaffAuth, the sign-in: a Hubstaff personal access token is a refresh
// token. It is exchanged for an access token at
// POST https://account.hubstaff.com/access_tokens (grant_type=refresh_token,
// as a form); the access token is kept until a minute before it runs out.
// The answer can carry a new refresh token, and then the old one may stop
// working, so the newest is kept in Studio's keystore (in memory when there
// is none), under a name made from the token the user pasted, and used on
// the next sync. Pasting a new token starts again from that one.
//
// readWindows, a stream that reads itself: activities (time_slot[start] and
// time_slot[stop], at most 7 days apart) and daily activities (date[start]
// and date[stop], at most 31 days apart) are asked for in windows from where
// the read starts to now, each window paged with page_start_id and the
// pagination.next_page_start_id of each answer.

const crypto = require('node:crypto');

const TOKEN_URL = 'https://account.hubstaff.com/access_tokens';
const DAY = 86400000;

let keystore = null;
const memory = new Map();
const sessions = new Map();

const nameOf = (config) => `inlet-hubstaff-${crypto.createHash('sha256').update(String(config.personal_access_token || '').trim()).digest('hex').slice(0, 32)}`;
const stored = async (name) => (keystore ? (await keystore.getCredential(name)) || null : memory.get(name) || null);
const store = async (name, token) => {
  if (keystore) await keystore.setCredential(name, token);
  else memory.set(name, token);
};

const refused = (error) => {
  const body = error.body || {};
  const detail = body.error_description || body.error || '';
  // No status on purpose: the check's messages for API answers do not apply.
  const out = new Error(`Hubstaff refused the personal access token${detail ? ` (${String(detail).replace(/[.\s]+$/, '')})` : ''}. Make a new one in the Hubstaff developer portal (Personal access tokens) and paste it; a token not used for 90 days stops working.`);
  out.failureType = 'config_error';
  return out;
};

const exchange = (http, refreshToken) =>
  http.request({
    method: 'POST',
    url: TOKEN_URL,
    form: { grant_type: 'refresh_token', refresh_token: refreshToken },
    retries: 2,
    errorText: (status, body) => (body && (body.error_description || body.error)) || '',
  });

// auth hook: { headers } with a Bearer access token.
const hubstaffAuth = async (scope, { http }) => {
  const { config } = scope;
  const pasted = String(config.personal_access_token || '').trim();
  const name = nameOf(config);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  const newest = (await stored(name)) || pasted;
  let res;
  try {
    res = await exchange(http, newest);
  } catch (error) {
    if (error.status !== 400 && error.status !== 401) throw error;
    if (newest === pasted) throw refused(error);
    try {
      res = await exchange(http, pasted);
    } catch (again) {
      if (again.status === 400 || again.status === 401) throw refused(again);
      throw again;
    }
  }
  const body = res.body || {};
  if (!body.access_token) throw refused({ body: { error: 'no access token in the answer' } });
  if (body.refresh_token && body.refresh_token !== newest) await store(name, body.refresh_token);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// The windows [start, stop) from `from` to `to`, `days` long at most.
const windows = (from, to, days) => {
  const out = [];
  for (let a = from; a < to; a += days * DAY) out.push([a, Math.min(a + days * DAY, to)]);
  return out;
};

const iso = (t) => `${new Date(Math.floor(t / 1000) * 1000).toISOString().slice(0, 19)}Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const startOf = (start) => {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(start)) ? `${start}T00:00:00Z` : String(start));
  return Number.isFinite(t) ? t : Date.now() - 30 * DAY;
};

const KINDS = {
  activities: { days: 7, path: (org) => `/organizations/${org}/activities`, key: 'activities', query: (a, b) => ({ 'time_slot[start]': iso(a), 'time_slot[stop]': iso(b) }) },
  // Days are inclusive; a window of 31 days is [a, a + 30 days].
  daily_activities: { days: 31, path: (org) => `/organizations/${org}/activities/daily`, key: 'daily_activities', query: (a, b) => ({ 'date[start]': day(a), 'date[stop]': day(b - DAY) }) },
};

async function* readWindows({ stream, start, slice, send, signal }) {
  const kind = KINDS[stream.name];
  const org = slice.parent.id;
  const now = Date.now();
  let from = startOf(start);
  // Daily activities go by whole days in UTC.
  if (stream.name === 'daily_activities') from = Date.parse(`${day(from)}T00:00:00Z`);
  const to = stream.name === 'daily_activities' ? Date.parse(`${day(now)}T00:00:00Z`) + DAY : now;
  for (const [a, b] of windows(from, to, kind.days)) {
    let pageStart = null;
    for (;;) {
      if (signal && signal.aborted) return;
      const res = await send({ path: kind.path(org), query: { ...kind.query(a, b), page_limit: 500, page_start_id: pageStart } }); // eslint-disable-line no-await-in-loop
      for (const record of (res.body && res.body[kind.key]) || []) yield record;
      const next = res.body && res.body.pagination && res.body.pagination.next_page_start_id;
      if (!next) break;
      if (next === pageStart) throw new Error(`Hubstaff gave the same next_page_start_id twice for ${stream.name}; stopped to avoid reading the same page forever`);
      pageStart = next;
    }
  }
}

// Not hooks: main.js passes Studio's keystore; tests forget access tokens.
const useKeystore = (service) => {
  keystore = service && typeof service.getCredential === 'function' && typeof service.setCredential === 'function' ? service : null;
};
const forgetAccessTokens = () => sessions.clear();

module.exports = { hubstaffAuth, readWindows, windows, useKeystore, forgetAccessTokens, nameOf };
