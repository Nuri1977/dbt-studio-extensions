'use strict';
// Recorded Healthchecks.io management API (v3) for the tests, written by hand
// in the shape of its API reference (healthchecks.io/docs/api); NOT captured
// from a real project. Every name in it is made up.
//
// X-Api-Key header on https://healthchecks.io/api/v3. GET /checks/ answers
// { checks } (a read-only key gives unique_key, not uuid), /channels/
// { channels }, /checks/{uuid or unique_key}/flips/ a bare array of
// { timestamp, up }. No paging. Errors are { error }; one 429.

const ORIGIN = 'https://healthchecks.io';
const KEY = 'hc_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');

const createHealthchecksApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const checks = [];
  const addCheck = (k) => checks.push({ name: `Backup ${k}`, slug: `backup-${k}`, tags: k % 2 ? 'prod db' : 'staging', desc: '', grace: 3600, n_pings: 10 * k, status: k === 1 ? 'down' : 'up', started: false, last_ping: iso(T0 + k * HOUR), next_ping: iso(T0 + (k + 24) * HOUR), manual_resume: false, methods: '', subject: '', timeout: 86400, last_duration: 12, unique_key: `uk${String(k).padStart(4, '0')}` });
  for (let k = 0; k < 3; k += 1) addCheck(k);
  const flips = { uk0001: [{ timestamp: iso(T0), up: 1 }, { timestamp: iso(T0 + HOUR), up: 0 }], uk0000: [{ timestamp: iso(T0), up: 1 }] };
  const channels = [{ id: '4ec5a071-2d08-4baa-898a-eb4eb3cd6941', name: 'Ops email', kind: 'email' }];
  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { error: 'wrong api key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'rate limit exceeded' } };
    if (req.path === '/api/v3/checks/') return { json: { checks } };
    if (req.path === '/api/v3/channels/') return { json: { channels } };
    const m = /^\/api\/v3\/checks\/([^/]+)\/flips\/$/.exec(req.path);
    if (m && checks.some((c) => c.unique_key === m[1])) return { json: flips[m[1]] || [] };
    return { status: 404, json: { error: 'not found' } };
  };
  return { key: KEY, handler, advance: () => addCheck(3) };
};

module.exports = { createHealthchecksApi, ORIGIN };
