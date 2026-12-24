'use strict';
// Recorded DigitalOcean API (v2) for the tests, written by hand in the shape
// of DigitalOcean's API reference (docs.digitalocean.com/reference/api); NOT
// captured from a real team. Every name in it is made up.
//
// https://api.digitalocean.com/v2 with "Authorization: Bearer <token>". Lists
// take page and per_page (at most 200) and answer { <things>, links: { pages:
// { next } }, meta: { total } }. Actions come newest first. Errors are
// { id, message }; one 429 on the way.

const ORIGIN = 'https://api.digitalocean.com';
const TOKEN = 'dop_v1_recorded0000000000000000000000';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

const createDigitaloceanApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const action = (k, t) => ({ id: 900000 + k, status: 'completed', type: k % 4 ? 'power_on' : 'snapshot', resource_id: 1000 + (k % 250), resource_type: 'droplet', region_slug: 'fra1', started_at: iso(t), completed_at: iso(t + 60000) });
  // 600 actions, four a day over the last 150 days, newest first.
  const actions = Array.from({ length: 600 }, (_, k) => action(k, NOW - (149 - Math.floor(k / 4)) * DAY + (k % 4) * 3600000)).reverse();
  const data = {
    droplets: Array.from({ length: 250 }, (_, k) => ({ id: 1000 + k, name: `web-${k}`, status: k % 20 ? 'active' : 'off', memory: 2048, vcpus: 1, disk: 50, locked: false, region: { slug: k % 2 ? 'fra1' : 'nyc3' }, size_slug: 's-1vcpu-2gb', image: { slug: 'ubuntu-24-04-x64' }, vpc_uuid: 'vpc-1', tags: k % 3 ? [] : ['prod'], volume_ids: [], features: ['monitoring'], created_at: iso(NOW - 200 * DAY) })),
    volumes: Array.from({ length: 6 }, (_, k) => ({ id: `vol-${k}`, name: `data-${k}`, description: '', size_gigabytes: 100, filesystem_type: 'ext4', region: { slug: 'fra1' }, droplet_ids: [1000 + k], tags: [], created_at: iso(NOW - 90 * DAY) })),
    databases: Array.from({ length: 2 }, (_, k) => ({ id: `db-${k}`, name: `pg-${k}`, engine: 'pg', version: '16', status: 'online', size: 'db-s-1vcpu-1gb', region: 'fra1', num_nodes: 1, project_id: 'proj-0', private_network_uuid: 'vpc-1', tags: [], created_at: iso(NOW - 300 * DAY) })),
    apps: Array.from({ length: 3 }, (_, k) => ({ id: `app-${k}`, spec: { name: `site-${k}` }, owner_uuid: 'team-1', project_id: 'proj-0', default_ingress: `https://site-${k}.ondigitalocean.app`, live_url: `https://site-${k}.ondigitalocean.app`, region: { slug: 'fra' }, tier_slug: 'basic', active_deployment: { id: `dep-${k}` }, created_at: iso(NOW - 60 * DAY), updated_at: iso(NOW - DAY), last_deployment_created_at: iso(NOW - DAY) })),
    domains: [{ name: 'acme.example', ttl: 1800, zone_file: '$ORIGIN acme.example.' }, { name: 'acme-test.example', ttl: 3600, zone_file: '' }],
    projects: Array.from({ length: 2 }, (_, k) => ({ id: `proj-${k}`, name: k ? 'Staging' : 'Production', description: '', purpose: 'Web Application', environment: k ? 'Staging' : 'Production', owner_uuid: 'team-1', is_default: k === 0, created_at: iso(NOW - 400 * DAY), updated_at: iso(NOW - 10 * DAY) })),
    actions,
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { id: 'Unauthorized', message: 'Unable to authenticate you' } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { id: 'too_many_requests', message: 'API Rate limit exceeded.' } };
    if (req.path === '/v2/account') return { json: { account: { uuid: 'u1', status: 'active', team: { uuid: 'team-1', name: 'Acme' } } } };
    const what = req.path.replace(/^\/v2\//, '');
    const rows = data[what];
    if (!rows) return { status: 404, json: { id: 'not_found', message: 'The resource you were accessing could not be found.' } };
    const per = Number(req.query.get('per_page') || 20);
    if (per > 200) return { status: 422, json: { id: 'unprocessable_entity', message: 'per_page must be at most 200' } };
    const page = Number(req.query.get('page') || 1);
    const pages = {};
    if (page * per < rows.length) pages.next = `${ORIGIN}${req.path}?page=${page + 1}&per_page=${per}`;
    return { json: { [what]: rows.slice((page - 1) * per, page * per), links: { pages }, meta: { total: rows.length } } };
  };

  return {
    token: TOKEN,
    handler,
    // A new action today.
    advance: () => { actions.unshift(action(600, NOW + 5 * 3600000)); },
  };
};

module.exports = { createDigitaloceanApi, ORIGIN };
