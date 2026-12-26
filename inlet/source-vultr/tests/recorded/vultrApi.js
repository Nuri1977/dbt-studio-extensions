'use strict';
// Recorded Vultr API (v2) for the tests, written by hand in the shape of
// Vultr's API reference (www.vultr.com/api); NOT captured from a real account.
// Every name in it is made up.
//
// Bearer key on https://api.vultr.com/v2. Lists answer { <list>: [...], meta:
// { total, links: { next, prev } } } and take per_page and cursor; next is ''
// on the last page. Errors are { error, status }; one 429 on the way.

const ORIGIN = 'https://api.vultr.com';
const KEY = 'VULTRKEY123';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');

const createVultrApi = () => {
  let calls = 0;
  const T0 = Date.now() - 40 * DAY;
  const instances = ['i1', 'i2'].map((id) => ({ id, label: `web-${id}`, hostname: id, os: 'Debian 12 x64', os_id: 2136, app_id: 0, plan: 'vc2-1c-1gb', region: 'fra', ram: 1024, disk: 25, vcpu_count: 1, allowed_bandwidth: 1, main_ip: '192.0.2.10', v6_main_ip: '', status: 'active', power_status: 'running', server_status: 'ok', firewall_group_id: '', features: [], tags: [], date_created: iso(T0) }));
  const bare = [{ id: 'bm1', label: 'db', os: 'Ubuntu 24.04', os_id: 2284, plan: 'vbm-4c-32gb', region: 'fra', ram: '32768 MB', disk: '2x 240GB SSD', cpu_count: 4, main_ip: '192.0.2.20', status: 'active', features: [], tags: [], date_created: iso(T0) }];
  const blocks = [{ id: 'b1', label: 'data', region: 'fra', size_gb: 50, cost: 5, status: 'active', attached_to_instance: 'i1', mount_id: 'fra-abc', block_type: 'high_perf', date_created: iso(T0) }];
  const vke = [{ id: 'k1', label: 'k8s', region: 'fra', version: 'v1.31.0+1', status: 'active', ip: '192.0.2.30', endpoint: 'k1.vultr-k8s.com', cluster_subnet: '10.244.0.0/16', service_subnet: '10.96.0.0/12', node_pools: [{ id: 'np1', node_quantity: 3 }], date_created: iso(T0) }];
  const lbs = [{ id: 'lb1', label: 'lb', region: 'fra', status: 'active', ipv4: '192.0.2.40', ipv6: '', instances: ['i1', 'i2'], forwarding_rules: [{ frontend_port: 80, backend_port: 80 }], generic_info: { balancing_algorithm: 'roundrobin' }, date_created: iso(T0) }];
  const snapshots = [{ id: 's1', description: 'before upgrade', size: 25000000000, compressed_size: 2000000000, status: 'complete', os_id: 2136, app_id: 0, date_created: iso(T0) }];
  const history = [];
  const addCharge = (t) => history.unshift({ id: 5000 + history.length, date: iso(t), type: 'invoice', description: 'Invoice #', amount: 12.5, balance: -12.5 });
  for (let k = 0; k < 130; k += 1) addCharge(T0 + k * 3600000);
  const invoices = [{ id: 900, date: iso(T0), description: 'Invoice #900', amount: 30, balance: 0 }];
  const lists = { instances: ['instances', instances], 'bare-metals': ['bare_metals', bare], blocks: ['blocks', blocks], 'kubernetes/clusters': ['vke_clusters', vke], 'load-balancers': ['load_balancers', lbs], snapshots: ['snapshots', snapshots], 'billing/history': ['billing_history', history], 'billing/invoices': ['billing_invoices', invoices] };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: 'Invalid API token.', status: 401 } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit reached', status: 429 } };
    if (req.path === '/v2/account') return { json: { account: { name: 'Pat Doe', email: 'pat@example.com', balance: -12.5 } } };
    const l = lists[req.path.replace('/v2/', '')];
    if (!l) return { status: 404, json: { error: 'Not found', status: 404 } };
    const per = Math.min(Number(req.query.get('per_page') || 100), 500);
    const start = Number(req.query.get('cursor') ? Buffer.from(req.query.get('cursor'), 'base64').toString().replace('next__', '') : 0);
    const next = start + per < l[1].length ? Buffer.from(`next__${start + per}`).toString('base64') : '';
    return { json: { [l[0]]: l[1].slice(start, start + per), meta: { total: l[1].length, links: { next, prev: '' } } } };
  };
  return { key: KEY, handler, advance: () => addCharge(Date.now() - 1000) };
};

module.exports = { createVultrApi, ORIGIN };
