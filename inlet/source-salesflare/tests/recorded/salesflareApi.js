'use strict';
// Recorded Salesflare API for the tests, written by hand in the shape of
// Salesflare's API reference (api.salesflare.com/docs); NOT captured from a
// real team. Every name in it is made up.
//
// Bearer API key on https://api.salesflare.com. Lists answer a bare array and
// take limit and offset. Errors are { statusCode, error, message }; one 429.

const ORIGIN = 'https://api.salesflare.com';
const TOKEN = 'salesflare-key-123';
const t = '2026-11-02T09:00:00.000Z';
const st = { creation_date: t, modification_date: t };

const createSalesflareApi = () => {
  let calls = 0;
  const accounts = Array.from({ length: 120 }, (_, k) => ({ id: 100 + k, name: `Acme ${k}`, domain: `acme${k}.example`, website: `https://acme${k}.example`, size: 10, owner: { id: 1, name: 'Sam' }, addresses: [], phone_numbers: [], tags: [], custom: { region: 'EU' }, ...st }));
  const contacts = Array.from({ length: 30 }, (_, k) => ({ id: 500 + k, name: `Ada ${k}`, firstname: 'Ada', lastname: `${k}`, email: `ada${k}@example.com`, account: { id: 100 + k, name: `Acme ${k}` }, owner: { id: 1 }, tags: [{ id: 7, name: 'lead' }], custom: {}, archived: false, ...st }));
  const opportunities = Array.from({ length: 10 }, (_, k) => ({ id: 800 + k, name: `Deal ${k}`, account: { id: 100 + k }, owner: { id: 1 }, stage: { id: 41, name: 'Proposal', pipeline: { id: 4 } }, value: 5000 + k, currency: { id: 1, iso: 'EUR' }, probability: 50, close_date: '2027-01-31', done: false, lost_reason: null, tags: [], custom: {}, ...st }));
  const tasks = Array.from({ length: 5 }, (_, k) => ({ id: 900 + k, description: `Follow up ${k}`, type: 'manual_task', account: { id: 100 + k }, reminder_date: t, completed: k === 0, assignees: [{ id: 1 }], ...st }));
  const users = [{ id: 1, name: 'Sam', email: 'sam@example.com', team: { id: 3 }, is_admin: true, disabled: false }];
  const pipelines = [{ id: 4, name: 'Sales', default: true, stages: [{ id: 41, name: 'Proposal' }] }];
  const tags = [{ id: 7, name: 'lead' }];
  const all = { accounts, contacts, opportunities, tasks, users, pipelines, tags };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { statusCode: 401, error: 'Unauthorized', message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { statusCode: 429, error: 'Too Many Requests', message: 'Rate limit exceeded' } };
    if (req.path === '/me') return { json: users[0] };
    const rows = all[req.path.slice(1)];
    if (!rows) return { status: 404, json: { statusCode: 404, error: 'Not Found', message: 'Not Found' } };
    const limit = Math.min(Number(req.query.get('limit') || 20), 100);
    const offset = Number(req.query.get('offset') || 0);
    return { json: rows.slice(offset, offset + limit) };
  };
  return { token: TOKEN, handler, advance: () => tags.push({ id: 8, name: 'customer' }) };
};

module.exports = { createSalesflareApi, ORIGIN };
