'use strict';
// Recorded Render API (v1) for the tests, written by hand in the shape of
// Render's API reference (api-docs.render.com); NOT captured from a real
// account. Every name in it is made up.
//
// Bearer key on https://api.render.com/v1. Lists answer a bare array of
// { cursor, <object> } items and take limit (100 at most) and cursor (the
// cursor of the last item read). Errors are { id, message }; one 429 on the way.

const ORIGIN = 'https://api.render.com';
const KEY = 'rnd_key123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createRenderApi = () => {
  let calls = 0;
  const T0 = Date.now() - 10 * 24 * HOUR;
  const owner = { id: 'tea-1', name: 'Acme', email: 'ops@example.com', type: 'team' };
  const services = ['srv-a', 'srv-b'].map((id, k) => ({ id, name: `app-${k}`, type: k ? 'static_site' : 'web_service', ownerId: 'tea-1', slug: `app-${k}`, repo: 'https://example.com/acme/app', branch: 'main', autoDeploy: 'yes', suspended: 'not_suspended', suspenders: [], environmentId: null, dashboardUrl: `https://dashboard.render.com/web/${id}`, serviceDetails: { region: 'frankfurt', plan: 'starter' }, createdAt: iso(T0), updatedAt: iso(T0) }));
  const deploys = { 'srv-a': [], 'srv-b': [] };
  const addDeploy = (s, t) => deploys[s].unshift({ id: `dep-${s}-${deploys[s].length}`, status: 'live', trigger: 'new_commit', commit: { id: 'abc', message: 'Change', createdAt: iso(t) }, image: null, createdAt: iso(t), updatedAt: iso(t), finishedAt: iso(t + 60000) });
  for (let k = 0; k < 130; k += 1) addDeploy('srv-a', T0 + k * HOUR);
  addDeploy('srv-b', T0);
  const domains = { 'srv-a': [{ id: 'cdm-1', name: 'www.example.com', domainType: 'apex', publicSuffix: 'com', redirectForName: '', verificationStatus: 'verified', createdAt: iso(T0) }], 'srv-b': [] };
  const postgres = [{ id: 'dpg-1', name: 'main-db', plan: 'basic_256mb', region: 'frankfurt', status: 'available', version: '16', databaseName: 'app', databaseUser: 'app', diskSizeGB: 15, highAvailabilityEnabled: false, owner, environmentId: null, expiresAt: null, createdAt: iso(T0), updatedAt: iso(T0) }];
  const keyValue = [{ id: 'red-1', name: 'cache', plan: 'starter', region: 'frankfurt', status: 'available', version: '7', owner, environmentId: null, createdAt: iso(T0), updatedAt: iso(T0) }];
  const projects = [{ id: 'prj-1', name: 'Shop', owner, environmentIds: ['evm-1'], createdAt: iso(T0), updatedAt: iso(T0) }];
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { id: 'unauthorized', message: 'invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'rate limit exceeded' } };
    const limit = Math.min(Number(req.query.get('limit') || 20), 100);
    const out = (name, list) => { const c = req.query.get('cursor'); const start = c ? list.findIndex((r) => r.id === c) + 1 : 0; return { json: list.slice(start, start + limit).map((r) => ({ cursor: r.id, [name]: r })) }; };
    const lists = { '/v1/services': ['service', services], '/v1/owners': ['owner', [owner]], '/v1/postgres': ['postgres', postgres], '/v1/key-value': ['keyValue', keyValue], '/v1/projects': ['project', projects] };
    if (lists[req.path]) return out(...lists[req.path]);
    const m = /^\/v1\/services\/([\w-]+)\/(deploys|custom-domains)$/.exec(req.path);
    if (m && deploys[m[1]]) return m[2] === 'deploys' ? out('deploy', deploys[m[1]]) : out('customDomain', domains[m[1]]);
    return { status: 404, json: { id: 'not_found', message: 'not found' } };
  };
  return { key: KEY, handler, advance: () => addDeploy('srv-b', Date.now() - 1000) };
};

module.exports = { createRenderApi, ORIGIN };
