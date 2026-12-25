'use strict';
// Recorded Capsule CRM API (v2) for the tests, written by hand in the shape of
// Capsule's developer documentation (developer.capsulecrm.com); NOT captured
// from a real account. Every name in it is made up.
//
// Bearer token on https://api.capsulecrm.com/api/v2. Lists answer
// { <kind>: [...] }, take page and perPage, and link the next page in a Link
// header; parties, opportunities and kases take since. Errors are
// { message }; one 429 on the way.

const ORIGIN = 'https://api.capsulecrm.com';
const TOKEN = 'capsule-token-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createCapsuleApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const st = (t) => ({ createdAt: iso(T0), updatedAt: iso(t) });
  const parties = [];
  const addParty = (k, t) => parties.push({ id: 100 + k, type: k % 4 ? 'person' : 'organisation', firstName: k % 4 ? `Ada${k}` : null, lastName: k % 4 ? 'Stone' : null, name: k % 4 ? null : `Org ${k}`, jobTitle: 'Buyer', organisation: k % 4 ? { id: 100, name: 'Org 0' } : null, owner: { id: 1, name: 'Sam' }, emailAddresses: [{ id: k, type: 'Work', address: `ada${k}@example.com` }], phoneNumbers: [], addresses: [], websites: [], tags: k % 5 ? [] : [{ id: 7, name: 'VIP' }], fields: [], lastContactedAt: null, ...st(t) });
  for (let k = 0; k < 130; k += 1) addParty(k, T0 + k * HOUR);
  const milestones = [1, 2, 3].map((k) => ({ id: 300 + k, name: `Stage ${k}`, pipeline: { id: 31, name: 'Sales' }, probability: k * 30, complete: k === 3, displayOrder: k, daysUntilStale: 14, ...st(T0) }));
  const opportunities = Array.from({ length: 20 }, (_, k) => ({ id: 400 + k, name: `Deal ${k}`, party: { id: 100 + k }, milestone: { id: 301 + (k % 3), name: 'Stage' }, owner: { id: 1 }, value: { amount: 1000 + k, currency: 'EUR' }, probability: 30, expectedCloseOn: '2027-01-31', closedOn: null, lostReason: null, tags: [], fields: [], ...st(T0 + k * HOUR) }));
  const kases = Array.from({ length: 10 }, (_, k) => ({ id: 500 + k, name: `Project ${k}`, status: k % 2 ? 'OPEN' : 'CLOSED', party: { id: 100 + k }, opportunity: k ? null : { id: 400 }, owner: { id: 1 }, stage: null, tags: [], fields: [], ...st(T0 + k * HOUR) }));
  const tasks = Array.from({ length: 15 }, (_, k) => ({ id: 600 + k, description: `Call ${k}`, status: k % 3 ? 'OPEN' : 'COMPLETED', category: { id: 1, name: 'Call' }, owner: { id: 1 }, party: { id: 100 + k }, dueOn: '2027-01-10', completedAt: null, ...st(T0) }));
  const users = [1, 2, 3].map((k) => ({ id: k, username: `user${k}`, name: k === 1 ? 'Sam' : `User ${k}`, party: { id: 900 + k }, currency: 'EUR', timezone: 'Europe/Skopje', ...st(T0) }));
  const pipelines = [{ id: 31, name: 'Sales', description: null, ...st(T0) }];
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Bad credentials' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/api/v2/users/current') return { json: { user: users[0] } };
    const m = /^\/api\/v2\/([a-z]+)$/.exec(req.path);
    const all = m && { parties, opportunities, kases, tasks, users, pipelines, milestones }[m[1]];
    if (!all) return { status: 404, json: { message: 'Not found' } };
    const q = req.query;
    let rows = all;
    if (q.get('since')) rows = rows.filter((r) => Date.parse(r.updatedAt) > Date.parse(q.get('since')));
    const per = Math.min(Number(q.get('perPage') || 50), 100);
    const page = Number(q.get('page') || 1);
    const headers = {};
    if (page * per < rows.length) {
      const next = new URLSearchParams(q); next.set('page', String(page + 1));
      headers.link = `<${ORIGIN}${req.path}?${next}>; rel="next"`;
    }
    return { headers, json: { [m[1]]: rows.slice((page - 1) * per, page * per) } };
  };
  return { token: TOKEN, handler, advance: () => addParty(130, Date.now() - 1000) };
};

module.exports = { createCapsuleApi, ORIGIN };
