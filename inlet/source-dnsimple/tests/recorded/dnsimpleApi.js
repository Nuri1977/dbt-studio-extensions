'use strict';
// Recorded DNSimple API (v2) for the tests, written by hand in the shape of
// DNSimple's API reference (developer.dnsimple.com/v2); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer access token, paths under /v2/<account id>. Lists answer { data,
// pagination: { current_page, per_page, total_entries, total_pages } } and
// take page and per_page (100 at most). Errors are { message }; one 429.

const ORIGIN = 'https://api.dnsimple.com';
const AUTH = 'Bearer dnsimple_recorded_token';
const DAY = 24 * 3600 * 1000;

const createDnsimpleApi = () => {
  let calls = 0;
  const T0 = Date.now() - 300 * DAY;
  const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
  const domains = [];
  const add = (k) => domains.push({ id: 100 + k, account_id: 1385, registrant_id: k % 2 ? null : 7, name: `site${k}.example`, unicode_name: `site${k}.example`, state: k % 9 ? 'registered' : 'hosted', auto_renew: k % 3 === 0, private_whois: false, expires_at: k % 9 ? iso(T0 + 365 * DAY) : null, created_at: iso(T0 + k * DAY / 4), updated_at: iso(T0 + k * DAY / 4) });
  for (let k = 0; k < 150; k += 1) add(k);
  const zones = [{ id: 1, account_id: 1385, name: 'site0.example', reverse: false, secondary: false, active: true, last_transferred_at: null, created_at: iso(T0), updated_at: iso(T0) }, { id: 2, account_id: 1385, name: 'site1.example', reverse: false, secondary: false, active: false, last_transferred_at: null, created_at: iso(T0), updated_at: iso(T0) }];
  const records = { 'site0.example': Array.from({ length: 110 }, (_, k) => ({ id: 1000 + k, zone_id: 'site0.example', parent_id: null, name: k ? `host${k}` : '', content: k ? `192.0.2.${k % 250}` : 'ns1.dnsimple.com admin.dnsimple.com 1 7200 120 3600 300', ttl: 3600, priority: null, type: k ? 'A' : 'SOA', regions: ['global'], system_record: k === 0, created_at: iso(T0), updated_at: iso(T0) })), 'site1.example': [] };
  const certs = { 'site0.example': [{ id: 77, domain_id: 100, contact_id: 7, common_name: 'www.site0.example', alternate_names: ['site0.example'], years: 1, state: 'issued', authority_identifier: 'letsencrypt', auto_renew: true, expires_at: iso(T0 + 90 * DAY), created_at: iso(T0), updated_at: iso(T0) }] };
  const page = (rows, q) => {
    const per = Math.min(Number(q.get('per_page') || 30), 100);
    const p = Number(q.get('page') || 1);
    return { json: { data: rows.slice((p - 1) * per, p * per), pagination: { current_page: p, per_page: per, total_entries: rows.length, total_pages: Math.max(1, Math.ceil(rows.length / per)) } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { message: 'Authentication failed' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'API rate limit exceeded' } };
    const m = req.path.match(/^\/v2\/1385\/(domains|zones)(?:\/([^/]+)\/(records|certificates))?$/);
    if (!m) return { status: 404, json: { message: 'Account `1385` not found' } };
    if (!m[2]) return page(m[1] === 'domains' ? domains : zones, req.query);
    if (m[1] === 'zones' && m[3] === 'records') return records[m[2]] ? page(records[m[2]], req.query) : { status: 404, json: { message: 'Zone not found' } };
    if (m[1] === 'domains' && m[3] === 'certificates') return page(certs[m[2]] || [], req.query);
    return { status: 404, json: { message: 'Not found' } };
  };
  return { handler, advance: () => add(150) };
};

module.exports = { createDnsimpleApi, ORIGIN };
