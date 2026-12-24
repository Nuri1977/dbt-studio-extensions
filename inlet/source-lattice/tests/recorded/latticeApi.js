'use strict';
// Recorded Lattice API (v1) for the tests, written by hand in the shape of
// Lattice's developer reference (developer.latticehq.com); NOT captured from
// a real company. Every name in it is made up.
//
// https://api.latticehq.com/v1 with "Authorization: Bearer <api key>".
// Lists take limit (at most 100) and startingAfter (the endingCursor of the
// page before) and answer { object: 'list', data, hasMore, endingCursor }.
// Times are Unix seconds. Errors are { error: { message } }; one 429 on the way.

const ORIGIN = 'https://api.latticehq.com';
const KEY = 'lattice_recorded_000000000000';
const DAY = 86400;

const createLatticeApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const ref = (o, id) => (id === null ? null : { id, object: o, url: `/v1/${o}/${id}` });
  const users = Array.from({ length: 150 }, (_, k) => ({ id: `u${k}`, object: 'user', name: `Person ${k}`, preferredName: k % 5 ? null : `P${k}`, email: `p${k}@acme.example`, title: k % 10 ? 'Engineer' : 'Manager', status: k % 15 ? 'ACTIVE' : 'DEACTIVATED', isAdmin: k === 0, startDate: '2024-03-01', department: ref('department', `d${k % 6}`), manager: ref('user', k ? `u${Math.floor(k / 10) * 10}` : null), timezone: 'Europe/Berlin', externalUserId: `E${k}`, createdAt: NOW - 400 * DAY, updatedAt: NOW - 20 * DAY }));
  const update = (k, t) => ({ id: `up${k}`, object: 'update', user: ref('user', `u${k % 150}`), sentiment: ['happy', 'neutral', 'sad'][k % 3], responses: [{ question: 'How was your week?', answer: 'Fine' }], publishedAt: t + 3600, createdAt: t });
  // 300 updates, two a day over the last 150 days (the newest today).
  const updates = Array.from({ length: 300 }, (_, k) => update(k, NOW - (149 - Math.floor(k / 2)) * DAY));
  const data = {
    users,
    departments: Array.from({ length: 6 }, (_, k) => ({ id: `d${k}`, object: 'department', name: `Dept ${k}`, parent: ref('department', k ? 'd0' : null), createdAt: NOW - 500 * DAY })),
    goals: Array.from({ length: 30 }, (_, k) => ({ id: `g${k}`, object: 'goal', name: `Goal ${k}`, description: '', state: k % 3 ? 'Active' : 'Ended', status: 'onTrack', priority: 'high', isPrivate: k === 7, startDate: '2026-10-01', dueDate: '2026-12-31', parent: ref('goal', k > 5 ? `g${k % 5}` : null), department: ref('department', `d${k % 6}`), owners: [ref('user', `u${k}`)], createdAt: NOW - 90 * DAY, updatedAt: NOW - DAY })),
    reviewCycles: [{ id: 'rc0', object: 'reviewCycle', name: 'H1 2026', state: 'ENDED', launchedAt: NOW - 200 * DAY, endedAt: NOW - 150 * DAY, createdAt: NOW - 210 * DAY }, { id: 'rc1', object: 'reviewCycle', name: 'H2 2026', state: 'LAUNCHED', launchedAt: NOW - 20 * DAY, endedAt: null, createdAt: NOW - 30 * DAY }],
    feedbacks: Array.from({ length: 45 }, (_, k) => ({ id: `f${k}`, object: 'feedback', body: 'Thanks for the help', visibility: k % 2 ? 'PRIVATE' : 'PUBLIC', type: 'PRAISE', sender: ref('user', `u${k}`), recipient: ref('user', `u${k + 1}`), createdAt: NOW - k * DAY })),
    updates,
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: { message: 'Invalid API key' } } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Rate limit exceeded' } } };
    const rows = data[req.path.replace(/^\/v1\//, '')];
    if (!rows) return { status: 404, json: { error: { message: 'Not found' } } };
    const limit = Number(req.query.get('limit') || 25);
    if (limit > 100) return { status: 400, json: { error: { message: 'limit must be at most 100' } } };
    const after = req.query.get('startingAfter');
    const from = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
    if (after && from === 0) return { status: 400, json: { error: { message: 'Bad cursor' } } };
    const page = rows.slice(from, from + limit);
    const hasMore = from + limit < rows.length;
    return { json: { object: 'list', data: page, hasMore, endingCursor: hasMore ? page[page.length - 1].id : null } };
  };

  return {
    key: KEY,
    handler,
    // A new check-in update today.
    advance: () => { updates.push(update(300, NOW)); },
  };
};

module.exports = { createLatticeApi, ORIGIN };
