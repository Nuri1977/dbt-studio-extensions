'use strict';
// Recorded Gladly REST API (<organization>.gladly.com/api/v1) for the tests,
// written by hand from Gladly's API reference (developer.gladly.com), in the
// shape it documents. NOT captured from a real organization: every record
// here is sample data made up for the tests.
//
// Basic sign-in with an agent's email and API token; a wrong one is a 401
// { errors: [{ code, detail }] }. These lists are JSON arrays, not paged.
// One 429.

const ORIGIN = 'https://acme.gladly.com';
const EMAIL = 'api@acme.example.com';
const TOKEN = 'gladly-recorded-token-0001';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();

const createGladlyApi = () => {
  let calls = 0;
  const agents = Array.from({ length: 35 }, (_, k) => ({ id: `ag${k}`, name: `Agent ${k}`, emailAddress: `agent${k}@acme.example.com` }));
  const teams = Array.from({ length: 5 }, (_, k) => ({ id: `tm${k}`, name: `Team ${k}`, agentIds: agents.filter((_, i) => i % 5 === k).map((a) => a.id) }));
  const inboxes = ['Email', 'Chat', 'Voice', 'VIP'].map((name, k) => ({ id: `ib${k}`, name }));
  const topics = Array.from({ length: 22 }, (_, k) => ({ id: `tp${k}`, name: `Topic ${k}`, disabled: k > 19, parentId: k > 5 ? `tp${k % 6}` : undefined }));
  const jobs = Array.from({ length: 14 }, (_, k) => ({ id: `job${k}`, status: k === 13 ? 'IN_PROGRESS' : 'COMPLETED', parameters: { type: 'CONVERSATIONS', startAt: iso(T0 + k * 86400000), endAt: iso(T0 + (k + 1) * 86400000) }, files: k === 13 ? [] : ['conversation_items.jsonl', 'customers.jsonl'], updatedAt: iso(T0 + (k + 1) * 86400000 + 3600000) }));
  const auth = `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')}`;
  const handler = (req) => {
    if (req.headers.authorization !== auth) return { status: 401, json: { errors: [{ code: 'unauthorized', detail: 'Invalid credentials' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ code: 'rate_limited', detail: 'Too many requests' }] } };
    const lists = { '/api/v1/agents': agents, '/api/v1/teams': teams, '/api/v1/inboxes': inboxes, '/api/v1/topics': topics, '/api/v1/export/jobs': jobs };
    if (lists[req.path]) return { json: lists[req.path] };
    return { status: 404, json: { errors: [{ code: 'not_found', detail: 'Not found' }] } };
  };
  return {
    email: EMAIL,
    token: TOKEN,
    handler,
    // A new agent and the running export job finishes.
    advance: () => {
      agents.push({ id: 'ag35', name: 'Agent 35', emailAddress: 'agent35@acme.example.com' });
      jobs[13] = { ...jobs[13], status: 'COMPLETED', files: ['conversation_items.jsonl'], updatedAt: iso(Date.now()) };
    },
  };
};

module.exports = { createGladlyApi, ORIGIN };
