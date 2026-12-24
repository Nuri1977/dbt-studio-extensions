'use strict';
// Recorded Better Stack Uptime API for the tests, written by hand in the
// shape of Better Stack's Uptime API reference (betterstack.com/docs/uptime/
// api); NOT captured from a real team. Every name in it is made up.
//
// https://uptime.betterstack.com/api/v2/... and /api/v3/incidents with
// "Authorization: Bearer <token>". Lists take page and per_page (at most 250)
// and answer { data: [{ id, type, attributes, relationships }], pagination:
// { first, last, prev, next } }. Incidents take from (a day) and come newest
// first. Errors are { errors }; one 429 on the way.

const ORIGIN = 'https://uptime.betterstack.com';
const TOKEN = 'betterstack-recorded-token-0000000';
const DAY = 86400000;
const iso = (t) => (t === null ? null : new Date(t).toISOString());

const createBetterStackApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const item = (type, id, attributes, relationships) => ({ id: String(id), type, attributes, ...(relationships ? { relationships } : {}) });
  const incident = (k, t) => item('incident', 5000 + k, { name: `Site ${k % 60}`, url: `https://site${k % 60}.acme.example`, cause: 'Status 500', status: 'Resolved', regions: ['eu', 'us'], started_at: iso(t), acknowledged_at: iso(t + 300000), resolved_at: iso(t + 900000) }, { monitor: { data: { id: String(100 + (k % 60)), type: 'monitor' } } });
  // 200 incidents, two a day over the last 100 days, newest first.
  const incidents = Array.from({ length: 200 }, (_, k) => incident(k, NOW - (99 - Math.floor(k / 2)) * DAY + (k % 2) * 3600000)).reverse();
  const data = {
    'v2/monitors': Array.from({ length: 60 }, (_, k) => item('monitor', 100 + k, { url: `https://site${k}.acme.example`, pronounceable_name: `Site ${k}`, monitor_type: 'status', status: k % 20 ? 'up' : 'paused', check_frequency: 180, regions: ['us', 'eu'], paused_at: k % 20 ? null : iso(NOW - DAY), monitor_group_id: k % 2 ? 9 : null, last_checked_at: iso(NOW - 60000), created_at: iso(NOW - 300 * DAY), updated_at: iso(NOW - DAY) })),
    'v2/heartbeats': Array.from({ length: 4 }, (_, k) => item('heartbeat', 300 + k, { url: `https://uptime.betterstack.com/api/v1/heartbeat/x${k}`, name: `Cron ${k}`, period: 3600, grace: 300, status: 'up', heartbeat_group_id: null, created_at: iso(NOW - 50 * DAY), updated_at: iso(NOW - 5 * DAY) })),
    'v3/incidents': incidents,
    'v2/monitor-groups': [item('monitor_group', 9, { name: 'Production', sort_index: 0, paused: false, created_at: iso(NOW - 200 * DAY), updated_at: iso(NOW - 20 * DAY) })],
    'v2/status-pages': [item('status_page', 77, { company_name: 'Acme', company_url: 'https://acme.example', subdomain: 'acme', custom_domain: 'status.acme.example', aggregate_state: 'operational', created_at: iso(NOW - 250 * DAY), updated_at: iso(NOW - 2 * DAY) })],
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { errors: 'Invalid Team API Token' } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: 'Too many requests' } };
    const what = req.path.replace(/^\/api\//, '');
    let rows = data[what];
    if (!rows) return { status: 404, json: { errors: 'Resource not found' } };
    if (what === 'v3/incidents') {
      const from = req.query.get('from');
      rows = rows.filter((r) => !from || r.attributes.started_at >= new Date(from).toISOString());
    }
    const per = Number(req.query.get('per_page') || 50);
    if (per > 250) return { status: 400, json: { errors: 'per_page must be at most 250' } };
    const page = Number(req.query.get('page') || 1);
    const link = (p) => { const q = new URLSearchParams(req.query); q.set('page', String(p)); return `${ORIGIN}${req.path}?${q}`; };
    const last = Math.max(1, Math.ceil(rows.length / per));
    return { json: { data: rows.slice((page - 1) * per, page * per), pagination: { first: link(1), last: link(last), prev: page > 1 ? link(page - 1) : null, next: page < last ? link(page + 1) : null } } };
  };

  return {
    token: TOKEN,
    handler,
    // A new incident today.
    advance: () => { incidents.unshift(incident(200, NOW + 3 * 3600000)); },
  };
};

module.exports = { createBetterStackApi, ORIGIN };
