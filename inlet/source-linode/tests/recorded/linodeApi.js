'use strict';
// Recorded Linode API (v4) for the tests, written by hand in the shape of
// Linode's API reference (techdocs.akamai.com/linode-api); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer token on https://api.linode.com/v4. Lists answer { data, page, pages,
// results } and take page and page_size; events also take an X-Filter header
// ({ "created": { "+gte": ... } }). Errors are { errors: [{ reason }] }; one
// 429 on the way.

const ORIGIN = 'https://api.linode.com';
const TOKEN = 'ln-token-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', '');

const createLinodeApi = () => {
  let calls = 0;
  const T0 = Math.floor((Date.now() - 10 * 24 * HOUR) / 1000) * 1000;
  const instances = [1, 2].map((id) => ({ id, label: `web-${id}`, region: 'eu-central', type: 'g6-standard-1', status: 'running', image: 'linode/debian12', group: '', hypervisor: 'kvm', ipv4: ['192.0.2.1'], ipv6: '2001:db8::1/128', specs: { disk: 51200, memory: 2048, vcpus: 1 }, backups: { enabled: false }, created: iso(T0), updated: iso(T0), tags: ['web'] }));
  const volumes = [{ id: 10, label: 'data', region: 'eu-central', size: 20, status: 'active', linode_id: 1, filesystem_path: '/dev/disk/by-id/scsi-0Linode_Volume_data', created: iso(T0), updated: iso(T0), tags: [] }];
  const domains = [{ id: 20, domain: 'example.com', type: 'master', status: 'active', soa_email: 'admin@example.com', description: '', ttl_sec: 300, created: iso(T0), updated: iso(T0), tags: [] }];
  const nodebalancers = [{ id: 30, label: 'lb', region: 'eu-central', hostname: 'nb-192-0-2-9.frankfurt.nodebalancer.linode.com', ipv4: '192.0.2.9', ipv6: null, client_conn_throttle: 0, transfer: { in: 1.5, out: 3.2, total: 4.7 }, created: iso(T0), updated: iso(T0), tags: [] }];
  const clusters = [{ id: 40, label: 'k8s', region: 'eu-central', k8s_version: '1.31', control_plane: { high_availability: false }, created: iso(T0), updated: iso(T0), tags: [] }];
  const invoices = [{ id: 50, date: iso(T0), label: 'Invoice', subtotal: 10, tax: 2, total: 12 }];
  const events = [];
  const addEvent = (t) => events.push({ id: 1000 + events.length, action: 'linode_boot', status: 'finished', username: 'pat', entity: { id: 1, type: 'linode', label: 'web-1' }, secondary_entity: null, percent_complete: 100, seen: true, read: true, duration: 12.5, message: null, created: iso(t) });
  for (let k = 0; k < 150; k += 1) addEvent(T0 + k * HOUR);
  const lists = { '/v4/linode/instances': instances, '/v4/volumes': volumes, '/v4/domains': domains, '/v4/nodebalancers': nodebalancers, '/v4/lke/clusters': clusters, '/v4/account/invoices': invoices };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { errors: [{ reason: 'Invalid Token' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ reason: 'Too many requests' }] } };
    const page = Number(req.query.get('page') || 1);
    const size = Math.min(Math.max(Number(req.query.get('page_size') || 100), 25), 500);
    const out = (list) => ({ json: { data: list.slice((page - 1) * size, page * size), page, pages: Math.max(1, Math.ceil(list.length / size)), results: list.length } });
    if (req.path === '/v4/profile') return { json: { username: 'pat', email: 'pat@example.com' } };
    if (lists[req.path]) return out(lists[req.path]);
    if (req.path === '/v4/account/events') {
      const f = JSON.parse(req.headers['x-filter'] || '{}');
      const from = f.created ? Date.parse(`${f.created['+gte']}Z`) : 0;
      return out(events.filter((e) => Date.parse(`${e.created}Z`) >= from));
    }
    return { status: 404, json: { errors: [{ reason: 'Not found' }] } };
  };
  return { token: TOKEN, handler, advance: () => addEvent(Math.floor(Date.now() / 1000) * 1000 - 1000) };
};

module.exports = { createLinodeApi, ORIGIN };
