'use strict';
// Recorded ConfigCat Public Management API (v1) for the tests, written by
// hand in the shape of ConfigCat's API reference (api.configcat.com/docs); NOT
// captured from a real organization. Every name in it is made up.
//
// Basic auth with Public API credentials. Lists answer plain arrays with no
// paging; the audit log takes fromUtcDateTime. A refused login answers 401
// with { message }; one 429.

const ORIGIN = 'https://api.configcat.com';
const AUTH = `Basic ${Buffer.from('cc_user_recorded:cc_pass_recorded').toString('base64')}`;
const HOUR = 3600 * 1000;

const createConfigcatApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const organization = { organizationId: 'org-1', name: 'Acme' };
  const products = [
    { organization, productId: 'p-1', name: 'Web app', description: null, order: 0, reasonRequired: true },
    { organization, productId: 'p-2', name: 'Mobile', description: 'iOS and Android', order: 1, reasonRequired: false },
  ];
  const envs = { 'p-1': ['Test', 'Production'], 'p-2': ['Production'] };
  const configs = { 'p-1': [{ configId: 'c-1', name: 'Main config' }, { configId: 'c-2', name: 'Experiments' }], 'p-2': [{ configId: 'c-3', name: 'Main config' }] };
  const settings = {
    'c-1': Array.from({ length: 60 }, (_, k) => ({ settingId: 100 + k, key: `flag_${k}`, name: `Flag ${k}`, hint: null, order: k, settingType: k % 6 ? 'boolean' : 'string', configId: 'c-1', configName: 'Main config', tags: k % 10 ? [] : [{ tagId: 1, name: 'beta' }], createdAt: iso(T0 + k * HOUR) })),
    'c-2': [{ settingId: 300, key: 'new_checkout', name: 'New checkout', hint: 'A/B test', order: 0, settingType: 'boolean', configId: 'c-2', configName: 'Experiments', tags: [], createdAt: iso(T0) }],
    'c-3': [{ settingId: 400, key: 'dark_mode', name: 'Dark mode', hint: null, order: 0, settingType: 'boolean', configId: 'c-3', configName: 'Main config', tags: [], createdAt: iso(T0) }],
  };
  const tags = { 'p-1': [{ tagId: 1, name: 'beta', color: 'panther' }], 'p-2': [] };
  const logs = [];
  const add = (k, t) => logs.push({ auditLogId: 9000 + k, auditLogDateTime: iso(t), auditLogTypeEnum: 18, auditLogType: 'settingValueChanged', changeSetId: `cs-${k}`, userEmail: 'dev@example.com', userName: 'Dev One', where: 'Main config / Production', why: k % 2 ? 'rollout' : null, details: `flag_${k % 60}: false -> true`, actionTarget: `flag_${k % 60}` });
  for (let k = 0; k < 40; k += 1) add(k, T0 + k * 12 * HOUR);
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/v1/me') return { json: { email: 'dev@example.com', fullName: 'Dev One' } };
    if (req.path === '/v1/products') return { json: products };
    let m = req.path.match(/^\/v1\/products\/([^/]+)\/(environments|configs|tags|auditlogs)$/);
    if (m) {
      const product = products.find((p) => p.productId === m[1]);
      if (!product) return { status: 404, json: { message: 'Not found' } };
      if (m[2] === 'environments') return { json: envs[m[1]].map((name, k) => ({ product, environmentId: `${m[1]}-e${k}`, name, color: 'blue', description: null, order: k, reasonRequired: false })) };
      if (m[2] === 'configs') return { json: configs[m[1]].map((c, k) => ({ product, ...c, description: null, order: k, evaluationVersion: 'v2' })) };
      if (m[2] === 'tags') return { json: tags[m[1]].map((t) => ({ product, ...t })) };
      const from = Date.parse(req.query.get('fromUtcDateTime') || 0);
      return { json: m[1] === 'p-1' ? logs.filter((l) => Date.parse(l.auditLogDateTime) >= from) : [] };
    }
    m = req.path.match(/^\/v1\/configs\/([^/]+)\/settings$/);
    if (m && settings[m[1]]) return { json: settings[m[1]] };
    return { status: 404, json: { message: 'Not found' } };
  };
  return { handler, advance: () => add(40, Date.now() - HOUR / 2) };
};

module.exports = { createConfigcatApi, ORIGIN };
