'use strict';
// Recorded Pleo API for the tests, written by hand in the shape of Pleo's own
// API reference (developers.pleo.io): the Employees, Tags and Export APIs;
// NOT captured from a real company. Every name in it is made up.
//
// https://external.pleo.io, HTTP Basic with the API key as the user and an
// empty password. Lists take company_id, limit and a cursor (after, before)
// and answer { data: [...], pagination: { hasNextPage, hasPreviousPage,
// startCursor, endCursor, total, currentRequestPagination } }; tag groups
// answer { data } in one go. Errors are { type, message }; one 429 on the way.

const ORIGIN = 'https://external.pleo.io';
const KEY = 'pleo-recorded-api-key-0000000000';
const COMPANY = '4f3a2b10-0000-4000-8000-00000000c0de';
const HOUR = 3600000;
const DAY = 24 * HOUR;

const iso = (t) => new Date(t).toISOString();
const uuid = (prefix, k) => `${prefix}-0000-4000-8000-${String(k).padStart(12, '0')}`;
const fail = (status, message) => ({ status, json: { type: 'about:blank', message } });

const createPleoApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const employees = Array.from({ length: 230 }, (_, k) => ({ id: uuid('e0000000', k), companyId: COMPANY, firstName: `First${k}`, lastName: 'Acme', email: `e${k}@acme.example`, phone: null, code: k % 10 ? null : `EMP${k}`, externalId: null, jobTitle: k === 0 ? 'Finance lead' : null }));
  const groups = ['Department', 'Project'].map((name, k) => ({ id: uuid('a0000000', k), companyId: COMPANY, name, code: name.toUpperCase(), archived: false, metadata: {}, createdAt: '2025-01-01T10:00:00.000Z', updatedAt: '2025-06-01T10:00:00.000Z' }));
  const tags = Array.from({ length: 140 }, (_, k) => ({ id: uuid('b0000000', k), groupId: groups[k % 2].id, name: `Tag ${k}`, code: `T${k}`, archived: k % 20 === 19, createdAt: '2025-01-01T10:00:00.000Z', updatedAt: '2025-06-01T10:00:00.000Z' }));
  const job = (k) => ({ id: uuid('c0000000', k), companyId: COMPANY, status: k === 2 ? 'in_progress' : 'completed', targetSystem: 'api', createdAt: iso(NOW - (3 - k) * DAY), updatedAt: iso(NOW - (3 - k) * DAY + HOUR) });
  const jobs = [job(0), job(1), job(2)];
  const items = (j) => Array.from({ length: [120, 30, 5, 7][j] }, (_, k) => ({ id: uuid(`d000000${j}`, k), accountingEntryId: uuid(`f000000${j}`, k), status: k % 15 ? 'success' : 'failed', amount: { value: 10 + k, currency: 'EUR' }, accountCode: '6000' }));

  const list = (req, rows) => {
    const limit = Number(req.query.get('limit') || 20);
    if (limit > 100) return fail(400, 'limit must be at most 100');
    const after = req.query.get('after');
    const start = after ? Number(Buffer.from(after, 'base64url').toString()) : 0;
    const page = rows.slice(start, start + limit);
    const more = start + limit < rows.length;
    return { json: { data: page, pagination: { currentRequestPagination: { after, limit }, hasNextPage: more, hasPreviousPage: start > 0, startCursor: Buffer.from(String(start)).toString('base64url'), endCursor: Buffer.from(String(start + page.length)).toString('base64url'), total: rows.length } } };
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `${KEY}:`) return fail(401, 'Unauthorized');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Requests' } };
    const company = req.query.get('company_id');
    if (company && company !== COMPANY) return fail(403, 'The API key has no access to this company');
    if (req.path === '/v2/employees') return list(req, employees);
    if (req.path === '/v0/tag-groups') return { json: { data: groups } };
    if (req.path === '/v0/tags') return list(req, tags);
    if (req.path === '/v3/export-jobs') return list(req, jobs);
    if (req.path === '/v3/export-items') {
      const j = jobs.findIndex((x) => x.id === req.query.get('job_id'));
      if (j < 0) return fail(422, 'job_id is required');
      return list(req, items(j));
    }
    return fail(404, 'Not Found');
  };

  return {
    key: KEY,
    company: COMPANY,
    handler,
    // A new employee and a new export job.
    advance: () => {
      employees.push({ ...employees[1], id: uuid('e0000000', 230), email: 'new@acme.example' });
      jobs.push(job(3));
    },
  };
};

module.exports = { createPleoApi, ORIGIN };
