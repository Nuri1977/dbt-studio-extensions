'use strict';
// Recorded Cronitor API for the tests, written by hand in the shape of
// Cronitor's API reference (cronitor.io/docs/monitor-api); NOT captured from
// a real account. Every name in it is made up.
//
// Basic auth with the API key as the user name and no password. Lists answer
// { <things>: [...], page, page_size, total_<thing>_count } with 50 a page
// and take page (from 1). Errors are { detail }; one 429.

const ORIGIN = 'https://cronitor.io';
const AUTH = `Basic ${Buffer.from('cronitor_recorded_key:').toString('base64')}`;
const HOUR = 3600 * 1000;

const createCronitorApi = () => {
  let calls = 0;
  const T0 = Date.now() - 90 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const monitors = [];
  const add = (k) => monitors.push({ key: `job-${k}`, name: `Nightly job ${k}`, type: k % 4 ? 'job' : 'check', schedule: k % 4 ? '0 2 * * *' : 'every 60 seconds', schedule_tolerance: 1, grace_seconds: 60, timezone: 'UTC', platform: k % 4 ? 'linux cron' : 'http', passing: k % 13 !== 0, paused: k === 7, disabled: false, running: false, group: k % 2 ? 'nightly' : null, tags: k % 5 ? [] : ['billing'], environments: ['production'], assertions: k % 4 ? [] : ['response.code = 200'], notify: ['default'], request: k % 4 ? undefined : { url: `https://app${k}.example.com/health`, method: 'GET' }, created: iso(T0 + k * HOUR) });
  for (let k = 0; k < 120; k += 1) add(k);
  const groups = [{ key: 'nightly', name: 'Nightly', monitors: ['job-1', 'job-3'], created: iso(T0) }];
  const envs = [{ key: 'production', name: 'Production', with_alerts: true, active_monitors: 120, created: iso(T0) }, { key: 'staging', name: 'Staging', with_alerts: false, active_monitors: 0, created: iso(T0) }];
  const page = (name, rows, q) => {
    const p = Number(q.get('page') || 1);
    return { json: { [name]: rows.slice((p - 1) * 50, p * 50), page: p, page_size: 50, [`total_${name.replace(/s$/, '')}_count`]: rows.length } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 403, json: { detail: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    if (req.path === '/api/monitors') return page('monitors', monitors, req.query);
    if (req.path === '/api/groups') return page('groups', groups, req.query);
    if (req.path === '/api/environments') return page('environments', envs, req.query);
    return { status: 404, json: { detail: 'Not found.' } };
  };
  return { handler, advance: () => add(120) };
};

module.exports = { createCronitorApi, ORIGIN };
