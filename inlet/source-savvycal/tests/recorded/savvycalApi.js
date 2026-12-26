'use strict';
// Recorded SavvyCal REST API (v1) for the tests, written by hand in the shape
// of SavvyCal's API reference (developers.savvycal.com); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer token. Lists answer { entries, metadata: { after, before, limit } }
// and take limit and after (the cursor of the next page, null on the last).
// Errors are { message }; one 429.

const ORIGIN = 'https://api.savvycal.com';
const TOKEN = 'pt_secret_recorded';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createSavvycalApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const links = [{ id: 'link_a', name: 'Intro call', private_name: 'Intro', slug: 'intro', state: 'active', description: '', durations: [15, 30], default_duration: 30, scope: { id: 'scope_1' }, created_at: iso(T0), updated_at: iso(T0) },
    { id: 'link_b', name: 'Demo', private_name: null, slug: 'demo', state: 'disabled', description: 'Product demo', durations: [45], default_duration: 45, scope: { id: 'scope_1' }, created_at: iso(T0), updated_at: iso(T0) }];
  const events = [];
  const add = (k) => events.push({ id: `evt_${1000 + k}`, summary: `Call ${k}`, description: '', state: k % 9 ? 'confirmed' : 'canceled', duration: 30, start_at: iso(T0 + k * HOUR), end_at: iso(T0 + k * HOUR + HOUR / 2), link: { id: links[k % 2].id, slug: links[k % 2].slug }, organizer: { email: 'host@acme.example' }, attendees: [{ email: `guest${k}@mail.example`, is_organizer: false }], location: null, conferencing: { type: 'zoom' }, created_at: iso(T0 + k * HOUR - HOUR), updated_at: iso(T0 + k * HOUR - HOUR) });
  for (let k = 0; k < 160; k += 1) add(k);
  const page = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 20), 100);
    const from = q.get('after') ? rows.findIndex((r) => r.id === q.get('after')) + 1 : 0;
    const slice = rows.slice(from, from + limit);
    return { json: { entries: slice, metadata: { limit, before: null, after: from + limit < rows.length ? slice[slice.length - 1].id : null } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Invalid token' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/v1/me') return { json: { id: 'user_1', email: 'host@acme.example', display_name: 'Ada Host' } };
    if (req.path === '/v1/events') return page(events, req.query);
    if (req.path === '/v1/links') return page(links, req.query);
    return { status: 404, json: { message: 'Not found' } };
  };
  return { token: TOKEN, handler, advance: () => add(160) };
};

module.exports = { createSavvycalApi, ORIGIN };
