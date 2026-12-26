'use strict';
// Recorded OpenProject API v3 for the tests, written by hand in the shape of
// OpenProject's API documentation (www.openproject.org/docs/api); NOT captured
// from a real instance. Every name in it is made up.
//
// Basic auth with user apikey and the token. Collections answer HAL+JSON
// { _type: 'Collection', total, count, pageSize, offset, _embedded: { elements } }
// and take pageSize and offset (a page number from 1). filters is JSON text.
// Errors are { _type: 'Error', errorIdentifier, message }; one 429.

const ORIGIN = 'https://acme.openproject.example';
const AUTH = `Basic ${Buffer.from('apikey:op_recorded_token').toString('base64')}`;
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const link = (title, href) => ({ href, title });

const createOpenProjectApi = () => {
  let calls = 0;
  let now = Date.now();
  const T0 = now - 30 * 24 * HOUR;
  const wps = [];
  const addWp = (k, at) => wps.push({ _type: 'WorkPackage', id: 100 + k, lockVersion: 1, subject: `Task ${k}`, description: { format: 'markdown', raw: `Details ${k}`, html: '' }, startDate: '2026-11-01', dueDate: k % 3 ? '2026-12-01' : null, estimatedTime: k % 2 ? 'PT2H' : null, percentageDone: (k * 10) % 100, createdAt: iso(T0 + k * HOUR), updatedAt: iso(at ?? T0 + k * HOUR), _links: { self: { href: `/api/v3/work_packages/${100 + k}` }, type: link(k % 4 ? 'Task' : 'Bug', '/api/v3/types/1'), status: link(k % 5 ? 'In progress' : 'Closed', '/api/v3/statuses/7'), priority: link('Normal', '/api/v3/priorities/8'), project: link('Website', '/api/v3/projects/1'), assignee: k % 6 ? link('Dana Moss', '/api/v3/users/5') : { href: null }, author: link('Lee Park', '/api/v3/users/4'), responsible: { href: null }, version: link('1.0', '/api/v3/versions/2') } });
  for (let k = 0; k < 215; k += 1) addWp(k);
  const projects = [{ _type: 'Project', id: 1, identifier: 'website', name: 'Website', active: true, public: false, description: { raw: 'The public site' }, createdAt: iso(T0), updatedAt: iso(T0), _links: { parent: { href: null }, status: link('On track', '/api/v3/project_statuses/on_track') } }];
  const versions = [{ _type: 'Version', id: 2, name: '1.0', description: { raw: 'First release' }, startDate: '2026-11-01', endDate: '2026-12-31', status: 'open', sharing: 'none', createdAt: iso(T0), updatedAt: iso(T0), _links: { definingProject: link('Website', '/api/v3/projects/1') } }];
  const times = [{ _type: 'TimeEntry', id: 9, hours: 'PT1H30M', spentOn: '2026-12-02', comment: { raw: 'Review' }, createdAt: iso(T0), updatedAt: iso(T0), _links: { workPackage: link('Task 1', '/api/v3/work_packages/101'), project: link('Website', '/api/v3/projects/1'), user: link('Dana Moss', '/api/v3/users/5'), activity: link('Development', '/api/v3/time_entries/activities/1') } }];
  const statuses = [{ _type: 'Status', id: 7, name: 'In progress', isClosed: false, isDefault: false, isReadonly: false, color: '#1a67a3', position: 3 }, { _type: 'Status', id: 12, name: 'Closed', isClosed: true, isDefault: false, isReadonly: true, color: '#999999', position: 9 }];
  const since = (q) => {
    const f = q.get('filters');
    if (!f) return null;
    const v = JSON.parse(f)[0].updatedAt;
    if (v.operator !== '<>d') throw new Error(`unexpected operator ${v.operator}`);
    return v.values[0] ? Date.parse(v.values[0]) : null;
  };
  const coll = (rows, q, sorted) => {
    const from = since(q);
    let out = from == null ? rows : rows.filter((r) => Date.parse(r.updatedAt) >= from);
    if (sorted) out = [...out].sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    const size = Math.min(Number(q.get('pageSize') || 20), 1000);
    const p = Number(q.get('offset') || 1);
    const elements = out.slice((p - 1) * size, p * size);
    return { json: { _type: 'Collection', total: out.length, count: elements.length, pageSize: size, offset: p, _embedded: { elements } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { _type: 'Error', errorIdentifier: 'urn:openproject-org:api:v3:errors:Unauthenticated', message: 'You did not provide the correct credentials.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { _type: 'Error', errorIdentifier: 'urn:openproject-org:api:v3:errors:TooManyRequests', message: 'Too many requests.' } };
    if (req.path === '/api/v3/users/me') return { json: { _type: 'User', id: 5, name: 'Dana Moss' } };
    if (req.path === '/api/v3/work_packages') return coll(wps, req.query, true);
    if (req.path === '/api/v3/projects') return coll(projects, req.query);
    if (req.path === '/api/v3/versions') return coll(versions, req.query);
    if (req.path === '/api/v3/time_entries') return coll(times, req.query, true);
    if (req.path === '/api/v3/statuses') return { json: { _type: 'Collection', total: 2, count: 2, _embedded: { elements: statuses } } };
    return { status: 404, json: { _type: 'Error', errorIdentifier: 'urn:openproject-org:api:v3:errors:NotFound', message: 'Not found.' } };
  };
  const advance = () => { now += HOUR; wps[3].subject = 'Task 3 renamed'; wps[3].updatedAt = iso(now); addWp(215, now); };
  return { handler, advance };
};

module.exports = { createOpenProjectApi, ORIGIN };
