'use strict';
// Recorded Tally API (api.tally.so) for the tests, written by hand from
// Tally's API reference (developers.tally.so), in the shape it documents.
// NOT captured from a real account: every record here is sample data made up
// for the tests.
//
// Bearer API key; a wrong one is a 401 { message }. Lists take page (from 1)
// and limit and answer { items, page, limit, total, hasMore }; a form's
// submissions answer { page, limit, hasMore, questions, submissions } newest
// first and take startDate. One 429.

const ORIGIN = 'https://api.tally.so';
const KEY = 'tly-recordedtallykey000000001';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();

const createTallyApi = () => {
  let calls = 0;
  const sub = (formId, k, at) => ({ id: `${formId}s${k}`, formId, respondentId: `r${k % 30}`, isCompleted: k % 9 !== 0, submittedAt: iso(at), responses: [{ id: `q${k}`, questionId: 'qName', answer: `Person ${k}` }, { id: `q${k}b`, questionId: 'qScore', answer: k % 10 }] });
  const forms = [
    { id: 'wMx1ab', name: 'Customer survey', workspaceId: 'ws1', status: 'PUBLISHED', numberOfSubmissions: 250, isClosed: false, createdAt: iso(T0 - 86400000), updatedAt: iso(T0) },
    { id: 'nP2cd3', name: 'Event sign-up', workspaceId: 'ws1', status: 'PUBLISHED', numberOfSubmissions: 40, isClosed: true, createdAt: iso(T0 - 86400000), updatedAt: iso(T0) },
    { id: 'qR4ef5', name: 'Draft form', workspaceId: 'ws2', status: 'DRAFT', numberOfSubmissions: 0, isClosed: false, createdAt: iso(T0), updatedAt: iso(T0) },
  ];
  const subs = {
    wMx1ab: Array.from({ length: 250 }, (_, k) => sub('wMx1ab', k, T0 + k * 3 * 3600000)),
    nP2cd3: Array.from({ length: 40 }, (_, k) => sub('nP2cd3', k, T0 + k * 86400000)),
    qR4ef5: [],
  };
  const workspaces = [{ id: 'ws1', name: 'Marketing', members: [{ id: 'u1', email: 'owner@example.com' }], createdAt: iso(T0 - 9e9) }, { id: 'ws2', name: 'Drafts', members: [], createdAt: iso(T0 - 9e9) }];
  const list = (rows, q, key) => {
    const page = Number(q.get('page') ?? 1);
    const limit = Number(q.get('limit') ?? 50);
    if (!(limit >= 1 && limit <= 500)) return { status: 400, json: { message: 'limit must be between 1 and 500' } };
    const slice = rows.slice((page - 1) * limit, page * limit);
    return { json: { [key]: slice, page, limit, total: rows.length, hasMore: page * limit < rows.length } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/users/me') return { json: { id: 'u1', firstName: 'Owner', email: 'owner@example.com' } };
    if (req.path === '/forms') return list(forms, req.query, 'items');
    if (req.path === '/workspaces') return list(workspaces, req.query, 'items');
    const m = /^\/forms\/([^/]+)\/submissions$/.exec(req.path);
    if (m && subs[m[1]]) {
      const from = req.query.get('startDate') ? Date.parse(req.query.get('startDate')) : -Infinity;
      const rows = subs[m[1]].filter((s) => Date.parse(s.submittedAt) >= from).reverse();
      const out = list(rows, req.query, 'submissions');
      if (out.json) out.json.questions = [{ id: 'qName', type: 'INPUT_TEXT', title: 'Name' }];
      return out;
    }
    return { status: 404, json: { message: 'Not found' } };
  };
  return {
    key: KEY,
    handler,
    // Five new submissions to the survey.
    advance: () => { for (let k = 0; k < 5; k += 1) subs.wMx1ab.push(sub('wMx1ab', 250 + k, Date.now() - (5 - k) * 60000)); },
  };
};

module.exports = { createTallyApi, ORIGIN };
