'use strict';
// Recorded Smartlook REST API for the tests, written by hand in the shape of
// Smartlook's API overview and reference (integrations.smartlook.com); NOT
// captured from a real project. Every name in it is made up.
//
// Bearer token. Lists answer { data, pagination: { before, after }, _links:
// { nextPage, previousPage } } and take limit and after (a cursor). Session
// search is a POST with the same paging in its body. Errors are { message };
// one 429.

const ORIGIN = 'https://api.eu.smartlook.cloud';
const TOKEN = 'smartlook_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createSmartlookApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const events = Array.from({ length: 130 }, (_, k) => ({ id: `ev-${k}`, name: `Event ${k}`, type: k % 2 ? 'custom' : 'click', categoryId: k % 3 ? 'cat-1' : null, source: 'web', description: '', definition: { selector: `#b${k}` }, createdAt: iso(T0 + k * HOUR), updatedAt: iso(T0 + k * HOUR) }));
  const funnels = [1, 2].map((k) => ({ id: `fn-${k}`, name: `Funnel ${k}`, description: null, steps: [{ eventId: 'ev-1' }, { eventId: `ev-${k + 1}` }], createdAt: iso(T0), updatedAt: iso(T0) }));
  const sessions = [];
  const add = (k, t) => sessions.push({ id: `ss-${k}`, visitorId: `vi-${k % 25}`, startedAt: iso(t), endedAt: iso(t + 300000), duration: 300, pageCount: 1 + (k % 5), eventCount: 3 + k, country: 'MK', city: 'Skopje', browser: 'Chrome', os: 'Android', device: 'mobile', referrer: null, landingPage: '/', properties: k % 9 ? {} : { plan: 'free' } });
  for (let k = 0; k < 160; k += 1) add(k, T0 + k * HOUR);
  const page = (rows, limit, after) => {
    const at = Number(after || 0);
    const next = at + limit < rows.length ? String(at + limit) : null;
    return { json: { data: rows.slice(at, at + limit), pagination: { before: at ? String(at) : null, after: next }, _links: { nextPage: next ? `/api/v1/x?after=${next}` : null, previousPage: null } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Invalid token' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    const q = req.query;
    if (req.path === '/api/v1/events') return page(events, Math.min(Number(q.get('limit') || 20), 100), q.get('after'));
    if (req.path === '/api/v1/funnels') return page(funnels, Math.min(Number(q.get('limit') || 20), 100), q.get('after'));
    if (req.path === '/api/v1/sessions/search' && req.method === 'POST') {
      const b = req.body || {};
      const f = (b.filters || []).find((x) => x.name === 'startedAt');
      const rows = sessions.filter((s) => !f || Date.parse(s.startedAt) >= Date.parse(f.value));
      return page(rows, Math.min(Number(b.limit || 20), 100), b.after);
    }
    return { status: 404, json: { message: 'Not found' } };
  };
  return { token: TOKEN, handler, advance: () => add(160, Date.now() - 1000) };
};

module.exports = { createSmartlookApi, ORIGIN };
