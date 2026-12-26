'use strict';
// Recorded Raygun API (v3) for the tests, written by hand in the shape of
// Raygun's API reference (raygun.com/documentation/product-guides/raygun-api);
// NOT captured from a real account. Every name in it is made up.
//
// Bearer token on https://api.raygun.com/v3. Lists answer a bare array and take
// count and offset. Errors are problem details { type, title, status, detail };
// one 429 on the way.

const ORIGIN = 'https://api.raygun.com';
const TOKEN = 'rg-token-123';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

const createRaygunApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * DAY;
  const apps = [{ identifier: 'app1', name: 'Web shop', applicationUrl: 'https://app.raygun.com/app1' }, { identifier: 'app2', name: 'Mobile', applicationUrl: 'https://app.raygun.com/app2' }];
  const group = (app, k) => ({ identifier: `${app}-g${k}`, applicationIdentifier: app, message: `TypeError ${k}`, status: k % 3 ? 'active' : 'resolved', lastOccurredAt: iso(T0 + k * 3600000), createdAt: iso(T0), resolvedIn: null, discardFromVersion: null, applicationUrl: `https://app.raygun.com/${app}/errors/${k}` });
  const groups = { app1: Array.from({ length: 120 }, (_, k) => group('app1', k)), app2: Array.from({ length: 3 }, (_, k) => group('app2', k)) };
  const deployments = { app1: [1, 2].map((k) => ({ identifier: `d${k}`, version: `1.${k}.0`, ownerName: 'Pat Doe', emailAddress: 'pat@example.com', comment: 'Release', scmIdentifier: `abc${k}`, scmType: 'gitHub', deployedAt: iso(T0 + k * DAY), applicationUrl: '' })), app2: [{ identifier: 'd3', version: '2.0.0', ownerName: 'Sam Roe', emailAddress: 'sam@example.com', comment: '', scmIdentifier: 'def', scmType: 'gitLab', deployedAt: iso(T0), applicationUrl: '' }] };
  const customers = { app1: [{ identifier: 'c1', firstName: 'Ada', fullName: 'Ada Example', email: 'ada@example.com', isAnonymous: false, firstSeenAt: iso(T0), lastSeenAt: iso(T0 + DAY) }, { identifier: 'c2', firstName: null, fullName: null, email: null, isAnonymous: true, firstSeenAt: iso(T0), lastSeenAt: iso(T0) }], app2: [] };
  const pages = { app1: [{ identifier: 'p1', name: 'Home', uri: '/', lastSeenAt: iso(T0) }, { identifier: 'p2', name: 'Cart', uri: '/cart', lastSeenAt: iso(T0) }], app2: [] };
  const sets = { 'error-groups': groups, deployments, customers, pages };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { type: 'about:blank', title: 'Unauthorized', status: 401, detail: 'The access token is invalid' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { title: 'Too Many Requests', status: 429 } };
    const count = Math.min(Number(req.query.get('count') || 100), 500);
    const offset = Number(req.query.get('offset') || 0);
    const page = (list) => ({ json: list.slice(offset, offset + count) });
    if (req.path === '/v3/applications') return page(apps);
    const m = /^\/v3\/applications\/(\w+)\/([\w-]+)$/.exec(req.path);
    if (!m || !sets[m[2]] || !sets[m[2]][m[1]]) return { status: 404, json: { title: 'Not Found', status: 404 } };
    return page(sets[m[2]][m[1]]);
  };
  return { token: TOKEN, handler, advance: () => groups.app2.push(group('app2', 3)) };
};

module.exports = { createRaygunApi, ORIGIN };
