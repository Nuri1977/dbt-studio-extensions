'use strict';
// Recorded Checkly API (v1) for the tests, written by hand in the shape of
// Checkly's API reference (checklyhq.com/docs/api-reference); NOT captured
// from a real account. Every name in it is made up.
//
// Bearer user API key and an X-Checkly-Account header on
// https://api.checklyhq.com/v1. Lists answer a bare array and take limit (100
// at most) and page. Errors are { statusCode, error, message }; one 429.

const ORIGIN = 'https://api.checklyhq.com';
const KEY = 'cu_checkly123';
const ACCOUNT = '1f2e3d4c-0000-4000-8000-000000000001';
const t = '2026-11-02T09:00:00.000Z';
const st = { created_at: t, updated_at: t };
const uuid = (k) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;

const createChecklyApi = () => {
  let calls = 0;
  const checks = Array.from({ length: 110 }, (_, k) => ({ id: uuid(k), name: `Check ${k}`, checkType: k % 3 ? 'API' : 'BROWSER', activated: true, muted: false, frequency: 10, degradedResponseTime: 5000, maxResponseTime: 20000, groupId: k % 2 ? 3 : null, locations: ['eu-central-1'], tags: ['web'], runtimeId: '2025.04', ...st }));
  const groups = [{ id: 3, name: 'Website', activated: true, muted: false, concurrency: 3, locations: ['eu-central-1'], tags: [], ...st }];
  const statuses = checks.slice(0, 20).map((c, k) => ({ checkId: c.id, name: c.name, hasErrors: false, hasFailures: k === 4, isDegraded: false, longestRun: 900, shortestRun: 200, lastRunLocation: 'eu-central-1', lastCheckRunId: uuid(9000 + k), sslDaysRemaining: 60, ...st }));
  const channels = [{ id: 11, type: 'EMAIL', sendRecovery: true, sendFailure: true, sendDegraded: false, sslExpiry: true, sslExpiryThreshold: 30, config: { address: 'ops@example.com' }, ...st }];
  const windows = [];
  const all = { checks, 'check-groups': groups, 'check-statuses': statuses, 'alert-channels': channels, 'maintenance-windows': windows };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}` || req.headers['x-checkly-account'] !== ACCOUNT) return { status: 401, json: { statusCode: 401, error: 'Unauthorized', message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { statusCode: 429, error: 'Too Many Requests', message: 'Rate limit exceeded' } };
    const rows = all[req.path.replace('/v1/', '')];
    if (!rows) return { status: 404, json: { statusCode: 404, error: 'Not Found', message: 'Not Found' } };
    const limit = Math.min(Number(req.query.get('limit') || 10), 100);
    const page = Number(req.query.get('page') || 1);
    return { json: rows.slice((page - 1) * limit, page * limit) };
  };
  return { key: KEY, account: ACCOUNT, handler, advance: () => windows.push({ id: 21, name: 'Release night', startsAt: '2026-12-30T22:00:00.000Z', endsAt: '2026-12-30T23:00:00.000Z', repeatUnit: null, repeatInterval: null, repeatEndsAt: null, tags: ['web'], ...st }) };
};

module.exports = { createChecklyApi, ORIGIN };
