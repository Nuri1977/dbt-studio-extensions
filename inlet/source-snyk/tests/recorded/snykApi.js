'use strict';
// Recorded Snyk REST API for the tests, written by hand from Snyk's REST API
// reference (docs.snyk.io/snyk-api/reference), in the shape it documents. NOT
// captured from a real tenant: every record here is sample data made up for
// the tests.
//
// https://api.eu.snyk.io/rest (the EU region), signed in with
// "Authorization: token <token>"; every request needs version=YYYY-MM-DD; a
// wrong token answers 401 in JSON:API error shape ({ jsonapi, errors:
// [{ status, title, detail }] }). Lists answer { jsonapi, data: [{ id, type,
// attributes, relationships }], links: { self, next } }, at most limit=100 a
// page, cursor paged with starting_after; links.next is there only while
// more follow (here without the /rest prefix for some lists and with it for
// projects, both of which the connector follows). Issues take updated_after
// (ISO time). One 429 on the way.

const ORIGIN = 'https://api.eu.snyk.io';
const TOKEN = 'recorded-snyk-token-0a1b2c3d-4e5f-6a7b-8c9d';
const VERSION = '2024-10-15';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2024-01-01T00:00:00Z');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const createSnykApi = () => {
  let calls = 0;
  const iso = (t) => new Date(t).toISOString();
  const ORGS = [0, 1, 2].map((o) => ({ id: uuid(1000 + o), type: 'org', attributes: { name: `Org ${o}`, slug: `org-${o}`, group_id: o < 2 ? uuid(9000) : null, is_personal: o === 2, access_requests_enabled: false, created_at: iso(T0 + o * DAY), updated_at: iso(T0 + 10 * DAY) } }));
  const project = (o, k) => ({ id: uuid(20000 + o * 1000 + k), type: 'project', attributes: { name: `example-org/repo-${k}:package.json`, type: ['npm', 'maven', 'pip', 'sast'][k % 4], target_file: k % 4 === 3 ? '' : ['package.json', 'pom.xml', 'requirements.txt'][k % 4], target_reference: 'main', origin: 'github', created: iso(T0 + k * HOUR), status: k % 13 === 12 ? 'inactive' : 'active', business_criticality: k % 5 ? [] : ['high'], environment: ['backend'], lifecycle: ['production'], tags: [{ key: 'team', value: `t${k % 3}` }], read_only: false, settings: { recurring_tests: { frequency: 'daily' } } }, relationships: { organization: { data: { id: ORGS[o].id, type: 'org' } }, target: { data: { id: uuid(30000 + o * 1000 + Math.floor(k / 2)), type: 'target' } }, importer: { data: { id: uuid(500), type: 'user' } } } });
  const target = (o, k) => ({ id: uuid(30000 + o * 1000 + k), type: 'target', attributes: { display_name: `example-org/repo-${k * 2}`, url: `https://github.com/example-org/repo-${k * 2}`, is_private: k % 3 !== 0, created_at: iso(T0 + k * HOUR) }, relationships: { integration: { data: { id: uuid(700), type: 'integration', attributes: { integration_type: 'github' } } } } });
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  // Issues: one every 4 hours per org, changed most recently 30 minutes before
  // today's UTC midnight, 200 days, so a count from a day's start does not
  // change with the time of day.
  const issue = (o, k, updated) => ({ id: uuid(40000 + o * 10000 + k), type: 'issue', attributes: { key: `SNYK-JS-LIB${k}-${1000 + k}`, title: ['Prototype Pollution', 'Regular Expression Denial of Service', 'Cross-site Scripting', 'MIT license'][k % 4], type: k % 4 === 3 ? 'license' : 'package_vulnerability', status: k % 6 === 5 ? 'resolved' : 'open', effective_severity_level: ['low', 'medium', 'high', 'critical'][k % 4], ignored: k % 10 === 9, risk: { score: { value: 100 + (k % 900), model: 'v1' } }, problems: [{ id: `SNYK-JS-LIB${k}-${1000 + k}`, source: 'SNYK', type: 'vulnerability' }], coordinates: [{ is_upgradeable: k % 2 === 0, is_patchable: false, is_fixable_snyk: k % 2 === 0, representations: [{ dependency: { package_name: `lib${k}`, package_version: '1.0.0' } }] }], classes: [{ id: 'CWE-1321', source: 'CWE', type: 'weakness' }], created_at: iso(updated - 30 * DAY), updated_at: iso(updated) }, relationships: { organization: { data: { id: ORGS[o].id, type: 'organization' } }, scan_item: { data: { id: uuid(20000 + o * 1000 + (k % 120)), type: 'project' } } } });
  const counts = [120, 45, 8];
  const data = {
    projects: ORGS.map((_, o) => Array.from({ length: counts[o] }, (__, k) => project(o, k))),
    targets: ORGS.map((_, o) => Array.from({ length: Math.ceil(counts[o] / 2) }, (__, k) => target(o, k))),
    issues: ORGS.map((_, o) => Array.from({ length: 1200 }, (__, k) => issue(o, k, MIDNIGHT - 30 * MINUTE - (1199 - k) * 4 * HOUR))),
    members: ORGS.map((_, o) => Array.from({ length: o === 2 ? 1 : 12 + o }, (__, k) => ({ id: uuid(60000 + o * 100 + k), type: 'org_membership', attributes: { created_at: iso(T0 + k * DAY) }, relationships: { org: { data: { id: ORGS[o].id, type: 'org', attributes: { name: `Org ${o}` } } }, user: { data: { id: uuid(500 + k), type: 'user', attributes: { name: `Dev ${k}`, email: `dev${k}@example.com`, username: `dev${k}` } } }, role: { data: { id: uuid(800 + (k % 3)), type: 'org_role', attributes: { name: ['Org Admin', 'Org Collaborator', 'Org Viewer'][k % 3] } } } } }))),
    images: ORGS.map((_, o) => Array.from({ length: o === 0 ? 7 : 0 }, (__, k) => ({ id: `sha256:${String(k).padStart(64, 'a')}`, type: 'container_image', attributes: { names: [`registry.example.com/app-${k}:latest`], platform: 'linux/amd64', layers: [`sha256:${String(k).padStart(64, 'b')}`] } }))),
  };
  const groups = [{ id: uuid(9000), type: 'group', attributes: { name: 'Example group' } }];

  const err = (status, title, detail) => ({ status, json: { jsonapi: { version: '1.0' }, errors: [{ status: String(status), title, detail }] } });
  const list = (req, rows, withRest = false) => {
    const limit = Number(req.query.get('limit') || 10);
    if (!(limit >= 1 && limit <= 100)) return err(400, 'Bad Request', 'limit must be between 1 and 100');
    const after = req.query.get('starting_after');
    const i = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
    const out = rows.slice(i, i + limit);
    const links = { self: `${req.path.replace(/^\/rest/, '')}?version=${VERSION}&limit=${limit}` };
    if (i + limit < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('starting_after', out[out.length - 1].id);
      links.next = `${withRest ? '/rest' : ''}${req.path.replace(/^\/rest/, '')}?${q}`;
    }
    return { json: { jsonapi: { version: '1.0' }, data: out, links } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `token ${TOKEN}`) return err(401, 'Unauthorized', 'Authentication credentials not recognized, or user access is not provisioned.');
    if (req.query.get('version') !== VERSION) return err(400, 'Bad Request', 'version is required');
    calls += 1;
    if (calls === 7) return { ...err(429, 'Too Many Requests', 'Rate limit exceeded'), headers: { 'retry-after': '0' } };
    if (req.method !== 'GET') return err(405, 'Method Not Allowed', 'Only GET');
    const p = req.path.replace(/^\/rest/, '');
    if (p === '/self') return { json: { jsonapi: { version: '1.0' }, data: { id: uuid(500), type: 'user', attributes: { name: 'Dev 0', email: 'dev0@example.com', username: 'dev0' } } } };
    if (p === '/orgs') return list(req, ORGS);
    if (p === '/groups') return list(req, groups);
    const m = /^\/orgs\/([^/]+)\/(projects|targets|issues|memberships|container_images)$/.exec(p);
    const o = m ? ORGS.findIndex((x) => x.id === m[1]) : -1;
    if (o < 0) return err(404, 'Not Found', 'The org was not found');
    switch (m[2]) {
      case 'projects':
        return list(req, data.projects[o], true);
      case 'targets':
        return list(req, data.targets[o]);
      case 'memberships':
        return list(req, data.members[o]);
      case 'container_images':
        return list(req, data.images[o]);
      case 'issues': {
        const after = req.query.get('updated_after');
        if (after && Number.isNaN(Date.parse(after))) return err(400, 'Bad Request', 'updated_after is not a date-time');
        const rows = after ? data.issues[o].filter((x) => Date.parse(x.attributes.updated_at) > Date.parse(after)) : data.issues[o];
        return list(req, rows);
      }
      default:
        return err(404, 'Not Found', 'Not found');
    }
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    orgIds: ORGS.map((x) => x.id),
    handler,
    // A new project and target in the first org, an issue resolved and two new
    // issues there, a new member in the second org.
    advance: () => {
      data.projects[0].push(project(0, 120));
      data.targets[0].push(target(0, 60));
      const now = MIDNIGHT - 10 * MINUTE;
      const fixed = data.issues[0][100];
      fixed.attributes = { ...fixed.attributes, status: 'resolved', updated_at: iso(now) };
      data.issues[0].push(issue(0, 1200, now + MINUTE), issue(0, 1201, now + 2 * MINUTE));
      data.members[1].push({ ...data.members[1][0], id: uuid(60199) });
    },
  };
};

module.exports = { createSnykApi, ORIGIN };
