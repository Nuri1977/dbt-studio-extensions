'use strict';
// Recorded Dixa APIs for the tests, written by hand in the shape of Dixa's
// API reference (docs.dixa.io); NOT captured from a real organization. Every
// name in it is made up.
//
// dev.dixa.io (v1) takes the token as the Authorization header; lists answer
// { data, meta: { next } } and take pageLimit and pageKey. exports.dixa.io
// takes Authorization: Bearer <token> and answers a plain array of
// conversations created from created_after (a day, included) to
// created_before (a day, left out), times in milliseconds. One 429.

const DEV = 'https://dev.dixa.io';
const EXPORTS = 'https://exports.dixa.io';
const TOKEN = 'dixa_recorded_token';
const DAY = 24 * 3600 * 1000;

const createDixaApi = () => {
  let calls = 0;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const T0 = today - 30 * DAY;
  const convs = [];
  const add = (t, k) => convs.push({ id: 5000 + k, created_at: t, closed_at: k % 4 ? t + 3600000 : null, status: k % 4 ? 'closed' : 'open', initial_channel: k % 3 ? 'email' : 'widgetchat', direction: 'inbound', queue_id: 'q1', queue_name: 'Support', assignee_id: k % 4 ? 'ag1' : null, assignee_name: k % 4 ? 'Robin Agent' : null, requester_id: `eu${k % 50}`, requester_name: `Customer ${k % 50}`, requester_email: `customer${k % 50}@example.org`, subject: `Question ${k}`, language: 'en', tags: k % 5 ? [] : ['refund'], total_duration: 1200 });
  for (let k = 0; k < 120; k += 1) add(T0 + k * 6 * 3600000, k);
  const agents = Array.from({ length: 130 }, (_, k) => ({ id: `ag${k}`, displayName: `Agent ${k}`, email: `agent${k}@example.com`, firstName: 'Agent', lastName: String(k), phoneNumber: null, roles: k ? ['Agent'] : ['Admin', 'Agent'], additionalEmails: [], createdAt: new Date(T0).toISOString() }));
  const users = Array.from({ length: 50 }, (_, k) => ({ id: `eu${k}`, displayName: `Customer ${k}`, email: `customer${k}@example.org`, phoneNumber: null, firstName: 'Customer', lastName: String(k), externalId: k % 2 ? null : `crm-${k}`, customAttributes: { plan: k % 3 ? 'free' : 'paid' }, createdAt: new Date(T0).toISOString() }));
  const queues = [{ id: 'q1', name: 'Support', isDefault: true, organizationId: 'org1', priority: 1, queueThresholds: { WaitingConversations: 10 }, isDoNotOfferTimeoutEnabled: false }];
  const teams = [{ id: 't1', name: 'Tier 1' }, { id: 't2', name: 'Tier 2' }];
  const tags = [{ id: 'tag1', name: 'refund', color: '#ff0000', state: 'Active' }];
  const page = (path, rows, q) => {
    const limit = Number(q.get('pageLimit') || 50);
    const from = Number(q.get('pageKey') || 0);
    const meta = from + limit < rows.length ? { next: `${path}?pageLimit=${limit}&pageKey=${from + limit}` } : {};
    return { json: { data: rows.slice(from, from + limit), meta } };
  };
  const counted = (ok) => {
    if (!ok) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Requests' } };
    return null;
  };
  const dev = (req) => {
    const stop = counted(req.headers.authorization === TOKEN);
    if (stop) return stop;
    if (req.path === '/v1/agents') return page(req.path, agents, req.query);
    if (req.path === '/v1/endusers') return page(req.path, users, req.query);
    if (req.path === '/v1/queues') return { json: { data: queues } };
    if (req.path === '/v1/teams') return { json: { data: teams } };
    if (req.path === '/v1/tags') return { json: { data: tags } };
    return { status: 404, json: { message: 'Not Found' } };
  };
  const exportsApi = (req) => {
    const stop = counted(req.headers.authorization === `Bearer ${TOKEN}`);
    if (stop) return stop;
    if (req.path !== '/v1/conversation_export') return { status: 404, json: { message: 'Not Found' } };
    const from = Date.parse(`${req.query.get('created_after')}T00:00:00Z`);
    const to = Date.parse(`${req.query.get('created_before')}T00:00:00Z`);
    return { json: convs.filter((c) => c.created_at >= from && c.created_at < to) };
  };
  return { dev, exportsApi, today, advance: () => add(today, 120) };
};

module.exports = { createDixaApi, DEV, EXPORTS };
