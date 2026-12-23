'use strict';
// Code the Auth0 config cannot say on its own.
//
// readUsers: Auth0's user search (GET /users with q, search_engine=v3) pages
// through at most 1,000 results; a later page is refused. So users are read
// in windows: updated_at from where the read starts, oldest first
// (sort=updated_at:1), 100 to a page; when a window reaches 1,000 users, the
// next window starts at the last user's updated_at (to the second, which the
// range includes), and the users read twice are kept once (the stream
// dedupes). If 1,000 users share one second, no window can get past them,
// and the sync stops with an error rather than skip users. Identity provider
// tokens (sent only with the read:user_idp_tokens scope) are taken out of
// identities.
//
// readLogs: the tenant log is read by checkpoint: GET /logs?from=<log_id>&take=100
// gives the events after that log ID, in log ID order, with no limit on how
// many. A first read has no log ID yet, so it finds the oldest event from the
// start date with a search (q=date:[<day> TO *], sort=date:1, one result),
// and goes on by checkpoint from there.

const PAGE = 100;
const SEARCH_LIMIT = 1000;

// Auth0's search takes YYYY-MM-DDTHH:mm:ss (UTC), so a time is cut to the
// second (the range includes its start, so cutting down loses nothing).
const searchTime = (value) => {
  if (value === null || value === undefined || value === '') return '1970-01-01T00:00:00';
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  if (!Number.isFinite(t)) return '1970-01-01T00:00:00';
  return new Date(t).toISOString().slice(0, 19);
};

const searchDay = (value) => {
  if (value === null || value === undefined || value === '') return '1970-01-01';
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '1970-01-01';
};

const TOKEN_KEYS = ['access_token', 'refresh_token', 'access_token_secret', 'id_token'];

// A user with identity provider tokens taken out of its identities.
const withoutTokens = (user) => {
  if (!user || !Array.isArray(user.identities)) return user;
  return {
    ...user,
    identities: user.identities.map((identity) => Object.fromEntries(Object.entries(identity || {}).filter(([k]) => !TOKEN_KEYS.includes(k)))),
  };
};

const listOf = (body, key) => (Array.isArray(body) ? body : body && Array.isArray(body[key]) ? body[key] : []);

async function* readUsers({ start, send }) {
  let from = searchTime(start);
  for (;;) {
    let last = null;
    let read = 0;
    for (let page = 0; page * PAGE < SEARCH_LIMIT; page += 1) {
      const res = await send({ path: '/users', query: { q: `updated_at:[${from} TO *]`, search_engine: 'v3', sort: 'updated_at:1', page, per_page: PAGE } }); // eslint-disable-line no-await-in-loop
      const users = listOf(res.body, 'users');
      for (const user of users) yield withoutTokens(user);
      read += users.length;
      if (users.length) last = users[users.length - 1];
      if (users.length < PAGE) return;
    }
    // The window reached the search limit: go on from the last user's time.
    const next = searchTime(last && last.updated_at);
    if (read < SEARCH_LIMIT || !last) return;
    if (next <= from) {
      const error = new Error(`Auth0's user search reads at most ${SEARCH_LIMIT} users at a time, and more than that were changed at ${from} UTC, so the sync stopped rather than skip some. Set a start date after that time, or export those users with Auth0's user export job.`);
      error.failureType = 'config_error';
      throw error;
    }
    from = next;
  }
}

async function* readLogs({ config, start, send }) {
  let from = start === null || start === undefined || start === '' ? null : String(start);
  if (!from) {
    const res = await send({ path: '/logs', query: { q: `date:[${searchDay(config.start_date)} TO *]`, sort: 'date:1', page: 0, per_page: 1 } });
    const [first] = listOf(res.body, 'logs');
    if (!first) return;
    yield first;
    from = first.log_id;
  }
  for (;;) {
    const res = await send({ path: '/logs', query: { from, take: PAGE } }); // eslint-disable-line no-await-in-loop
    const events = listOf(res.body, 'logs').filter((e) => e && e.log_id !== from);
    for (const event of events) yield event;
    if (!events.length) return;
    const next = events[events.length - 1].log_id;
    if (next === from) return;
    from = next;
    if (events.length < PAGE - 1) return;
  }
}

module.exports = { readUsers, readLogs, searchTime, searchDay, withoutTokens };
