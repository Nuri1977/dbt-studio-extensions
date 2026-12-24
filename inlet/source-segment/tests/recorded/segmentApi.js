'use strict';
// Recorded Segment Public API for the tests, written by hand from Segment's
// own API reference (docs.segmentapis.com), in the shape it documents. NOT
// captured from a real workspace: every record here is sample data made up for
// the tests.
//
// https://api.segmentapis.com (eu1.api.segmentapis.com in the EU), signed in
// with a Public API token as a bearer token; a wrong token is a 401
// { errors: [{ type, message }] }, an audit trail on a plan without it a 403.
// GET / is the workspace. Lists answer { data: { <list>, pagination:
// { current, next, totalEntries } } } and take pagination.count (at most 200)
// and pagination.cursor; GET /audit-events also takes startTime.
// Sources, destinations and warehouses carry settings (some secret) and
// sources their write keys; the connector leaves those out. One 429 on the way.

const ORIGIN = 'https://api.segmentapis.com';
const TOKEN = 'sgp_recordedsegmenttoken00000000000000000001';
const WORKSPACE = 'ws9876543210';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();
const fail = (status, message, type = 'error') => ({ status, json: { errors: [{ type, message }] } });

const createSegmentApi = ({ auditTrail = true } = {}) => {
  let data;
  let calls = 0;
  // Audit event k: one every 4 hours from 20 days before the start date, so
  // 120 of 600 are older than 2025-01-01.
  const audit = (k, t = T0 - 20 * DAY + k * 4 * HOUR) => ({ id: `ae${String(k).padStart(8, '0')}`, timestamp: iso(t), type: ['Source Created', 'Destination Enabled', 'Destination Disabled', 'Tracking Plan Modified'][k % 4], actor: `user${k % 9}`, actorEmail: `user${k % 9}@example.com`, resourceId: `src${k % 7}`, resourceType: 'source', resourceName: `Source ${k % 7}` });
  const build = () => {
    data = {
      sources: Array.from({ length: 7 }, (_, k) => ({ id: `src${k}`, slug: `site-${k}`, name: `Site ${k}`, workspaceId: WORKSPACE, enabled: k !== 6, writeKeys: [`writekeysecret${k}`], metadata: { id: k % 2 ? 'IqDTy1TpoU' : 'xE5jKnuNea', slug: k % 2 ? 'http-api' : 'javascript', name: k % 2 ? 'HTTP API' : 'Javascript', categories: ['Website'] }, settings: { website: 'https://shop.example.com' }, labels: k ? [] : [{ key: 'env', value: 'prod' }] })),
      destinations: Array.from({ length: 15 }, (_, k) => ({ id: `dst${k}`, name: `Destination ${k}`, enabled: k % 4 !== 0, workspaceId: WORKSPACE, sourceId: `src${k % 7}`, metadata: { id: `cat${k % 3}`, name: ['Google Analytics 4', 'Amplitude', 'Webhooks'][k % 3], slug: ['google-analytics-4', 'amplitude', 'webhooks'][k % 3] }, settings: { apiKey: `destsecret${k}` } })),
      warehouses: Array.from({ length: 2 }, (_, k) => ({ id: `wh${k}`, workspaceId: WORKSPACE, enabled: true, metadata: { id: `whcat${k}`, name: k ? 'BigQuery' : 'Snowflake', slug: k ? 'bigquery' : 'snowflake' }, settings: { name: k ? 'Analytics BQ' : 'Main Snowflake', password: 'warehousesecret' } })),
      trackingPlans: Array.from({ length: 4 }, (_, k) => ({ id: `tp${k}`, slug: `plan-${k}`, name: `Plan ${k}`, description: 'Web events', type: k === 3 ? 'TEMPLATE' : 'LIVE', createdAt: iso(T0 - 300 * DAY), updatedAt: iso(T0 - k * DAY) })),
      users: Array.from({ length: 260 }, (_, k) => ({ id: `usr${String(k).padStart(5, '0')}`, name: `User ${k}`, email: `user${k}@example.com` })),
      auditEvents: Array.from({ length: 600 }, (_, k) => audit(k)),
    };
  };
  build();

  // A cursor is the offset of the next page, as text.
  const list = (req, rows, key) => {
    const count = Number(req.query.get('pagination.count') ?? 10);
    if (!(count >= 1 && count <= 200)) return fail(400, 'pagination.count must be between 1 and 200', 'invalid-argument');
    const cursor = req.query.get('pagination.cursor');
    const offset = cursor ? Number(Buffer.from(cursor, 'base64').toString()) : 0;
    const page = rows.slice(offset, offset + count);
    const next = offset + count < rows.length ? Buffer.from(String(offset + count)).toString('base64') : null;
    return { json: { data: { [key]: page, pagination: { current: cursor || 'MA==', next, totalEntries: rows.length } } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized', 'unauthorized');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ type: 'too-many-requests', message: 'Too many requests' }] } };
    const p = req.path.replace(/\/+$/, '') || '/';
    if (p === '/') return { json: { data: { workspace: { id: WORKSPACE, name: 'Acme', slug: 'acme' } } } };
    const lists = { '/sources': 'sources', '/destinations': 'destinations', '/warehouses': 'warehouses', '/tracking-plans': 'trackingPlans', '/users': 'users' };
    if (lists[p]) return list(req, data[lists[p]], lists[p]);
    if (p === '/audit-events') {
      if (!auditTrail) return fail(403, 'The audit trail is not available on this plan', 'forbidden');
      const since = req.query.get('startTime') ? Date.parse(req.query.get('startTime')) : 0;
      return list(req, data.auditEvents.filter((e) => Date.parse(e.timestamp) >= since).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), 'auditEvents');
    }
    return fail(404, 'Not found', 'not-found');
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Five new audit events, a new destination and a new user.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 5; k += 1) data.auditEvents.push(audit(600 + k, now - (5 - k) * 60000));
      data.destinations.push({ ...data.destinations[1], id: 'dst15', name: 'Destination 15' });
      data.users.push({ id: 'usr00260', name: 'User 260', email: 'user260@example.com' });
    },
  };
};

module.exports = { createSegmentApi, ORIGIN };
