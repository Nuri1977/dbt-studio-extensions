'use strict';
// Recorded Instatus API for the tests, written by hand in the shape of
// Instatus's API reference (instatus.com/help/api); NOT captured from a real
// account. Every name in it is made up.
//
// Bearer API key. Lists answer plain arrays; incidents and maintenances take
// page (from 1) and per_page (100 at most). Errors are { message }; one 429.

const ORIGIN = 'https://api.instatus.com';
const AUTH = 'Bearer instatus_recorded_key';
const HOUR = 3600 * 1000;

const createInstatusApi = () => {
  let calls = 0;
  const T0 = Date.now() - 120 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const pages = [
    { id: 'pg1', name: 'Acme status', subdomain: 'acme', customDomain: 'status.example.com', websiteUrl: 'https://example.com', status: 'UP', workspaceId: 'ws1', language: 'en', publicEmail: 'help@example.com', createdAt: iso(T0), updatedAt: iso(T0) },
    { id: 'pg2', name: 'Internal', subdomain: 'acme-internal', customDomain: null, websiteUrl: null, status: 'HASISSUES', workspaceId: 'ws1', language: 'en', publicEmail: null, createdAt: iso(T0), updatedAt: iso(T0) },
  ];
  const components = { pg1: ['API', 'Website', 'Dashboard'], pg2: ['VPN'] };
  const incidents = { pg1: [], pg2: [] };
  const add = (k) => incidents.pg1.push({ id: `inc${k}`, name: `Slow responses ${k}`, status: k ? 'RESOLVED' : 'MONITORING', impact: k % 3 ? 'MINOROUTAGE' : 'MAJOROUTAGE', started: iso(T0 + k * 12 * HOUR), resolved: k ? iso(T0 + k * 12 * HOUR + HOUR) : null, components: [{ id: 'pg1-c0', name: 'API', status: 'OPERATIONAL' }], updates: [{ id: `u${k}`, message: 'Looking into it', status: 'INVESTIGATING', created: iso(T0 + k * 12 * HOUR) }] });
  for (let k = 0; k < 215; k += 1) add(k);
  const maint = { pg1: [{ id: 'm1', name: 'Database upgrade', status: 'COMPLETED', start: iso(T0 + 24 * HOUR), duration: 60, autoStart: true, autoEnd: true, components: [{ id: 'pg1-c0', name: 'API' }], updates: [] }], pg2: [] };
  const page = (rows, q) => {
    const per = Math.min(Number(q.get('per_page') || 50), 100);
    const p = Number(q.get('page') || 1);
    return { json: rows.slice((p - 1) * per, p * per) };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/v2/pages') return { json: pages };
    const m = req.path.match(/^\/v1\/([^/]+)\/(components|incidents|maintenances)$/);
    if (!m || !components[m[1]]) return { status: 404, json: { message: 'Not found' } };
    if (m[2] === 'components') return { json: components[m[1]].map((name, k) => ({ id: `${m[1]}-c${k}`, name, description: null, status: m[1] === 'pg2' ? 'MAJOROUTAGE' : 'OPERATIONAL', order: k, showUptime: true, grouped: false, groupId: null })) };
    return page((m[2] === 'incidents' ? incidents : maint)[m[1]], req.query);
  };
  return { handler, advance: () => add(215) };
};

module.exports = { createInstatusApi, ORIGIN };
