'use strict';
// Recorded Hetzner Cloud API (v1) for the tests, written by hand in the shape
// of Hetzner's Cloud API reference (docs.hetzner.cloud); NOT captured from a
// real project. Every name in it is made up.
//
// Bearer token on https://api.hetzner.cloud/v1. Lists answer { <list>: [...],
// meta: { pagination: { page, per_page, previous_page, next_page, last_page,
// total_entries } } } and take page and per_page (50 at most). Errors are
// { error: { code, message } }; one 429 on the way.

const ORIGIN = 'https://api.hetzner.cloud';
const TOKEN = 'hz-token-123';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');

const createHetznerApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * DAY;
  const dc = { name: 'fsn1-dc14', location: { name: 'fsn1' } };
  const server = (id) => ({ id, name: `srv-${id}`, status: 'running', server_type: { name: 'cx22' }, datacenter: dc, image: { name: 'debian-12' }, public_net: { ipv4: { ip: '192.0.2.1' } }, private_net: [], primary_disk_size: 40, included_traffic: 21990232555520, outgoing_traffic: 1000, ingoing_traffic: 2000, backup_window: null, locked: false, rescue_enabled: false, protection: { delete: false, rebuild: false }, volumes: [], load_balancers: [], labels: { env: 'prod' }, created: iso(T0) });
  const servers = Array.from({ length: 60 }, (_, k) => server(100 + k));
  const lists = {
    servers,
    volumes: [{ id: 1, name: 'data', size: 10, status: 'available', server: 100, location: { name: 'fsn1' }, format: 'ext4', linux_device: '/dev/disk/by-id/scsi-0HC_Volume_1', protection: { delete: false }, labels: {}, created: iso(T0) }],
    networks: [{ id: 2, name: 'internal', ip_range: '10.0.0.0/16', subnets: [{ ip_range: '10.0.1.0/24' }], routes: [], servers: [100], load_balancers: [], expose_routes_to_vswitch: false, protection: { delete: false }, labels: {}, created: iso(T0) }],
    load_balancers: [{ id: 3, name: 'lb', load_balancer_type: { name: 'lb11' }, location: { name: 'fsn1' }, algorithm: { type: 'round_robin' }, public_net: {}, private_net: [], services: [], targets: [], included_traffic: 1, outgoing_traffic: 0, ingoing_traffic: 0, protection: { delete: false }, labels: {}, created: iso(T0) }],
    firewalls: [{ id: 4, name: 'web', rules: [{ direction: 'in', protocol: 'tcp', port: '443' }], applied_to: [{ type: 'server', server: { id: 100 } }], labels: {}, created: iso(T0) }],
    primary_ips: [{ id: 5, name: 'ip', ip: '192.0.2.1', type: 'ipv4', assignee_id: 100, assignee_type: 'server', auto_delete: true, blocked: false, datacenter: dc, dns_ptr: [], protection: { delete: false }, labels: {}, created: iso(T0) }],
    certificates: [{ id: 6, name: 'site', type: 'managed', domain_names: ['example.com'], fingerprint: '03:c7:55', not_valid_before: iso(T0), not_valid_after: iso(T0 + 90 * DAY), status: { issuance: 'completed' }, used_by: [], labels: {}, created: iso(T0) }],
    images: [{ id: 7, description: 'before upgrade', type: 'snapshot', status: 'available', image_size: 2.3, disk_size: 40, os_flavor: 'debian', os_version: '12', created_from: { id: 100, name: 'srv-100' }, bound_to: null, protection: { delete: false }, deprecated: null, labels: {}, created: iso(T0) }],
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: { code: 'unauthorized', message: 'unable to authenticate' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 'rate_limit_exceeded', message: 'limit reached' } } };
    const list = lists[req.path.replace('/v1/', '')];
    if (!list) return { status: 404, json: { error: { code: 'not_found', message: 'not found' } } };
    if (req.path === '/v1/images' && req.query.get('type') !== 'snapshot') return { json: { images: [], meta: {} } };
    const page = Number(req.query.get('page') || 1);
    const per = Math.min(Number(req.query.get('per_page') || 25), 50);
    const last = Math.max(1, Math.ceil(list.length / per));
    return { json: { [req.path.replace('/v1/', '')]: list.slice((page - 1) * per, page * per), meta: { pagination: { page, per_page: per, previous_page: page > 1 ? page - 1 : null, next_page: page < last ? page + 1 : null, last_page: last, total_entries: list.length } } } };
  };
  return { token: TOKEN, handler, advance: () => servers.push(server(200)) };
};

module.exports = { createHetznerApi, ORIGIN };
