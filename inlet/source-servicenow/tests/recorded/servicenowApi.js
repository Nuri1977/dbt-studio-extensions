'use strict';
// Recorded ServiceNow Table API for the tests, written by hand in the shape
// of ServiceNow's own REST API documentation; NOT captured from a real
// instance. Every name, number and record in it is made up.
//
// https://acme.service-now.com/api/now/table/<table>, HTTP Basic. Lists take
// sysparm_query (an encoded query; here sys_updated_on>=<time>, then
// ORDERBY), sysparm_limit, sysparm_offset, sysparm_display_value=false and
// sysparm_exclude_reference_link=true, and answer { result: [...] } with
// every value as text: times as "YYYY-MM-DD HH:MM:SS" in UTC, references as
// sys_ids, choices as their values. Errors are
// { error: { message, detail }, status: "failure" }; one 429 on the way.

const ORIGIN = 'https://acme.service-now.com';
const USER = 'inlet.reader';
const PASSWORD = 'recorded-password-0000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const sn = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const sid = (p, k) => `${p}${String(k).padStart(32 - p.length, '0')}`;
const fail = (status, message, detail = null) => ({ status, json: { error: { message, detail }, status: 'failure' } });

const createServiceNowApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  // n records of a table, updated every step, the newest two hours before
  // UTC midnight today.
  const series = (n, step, make) => Array.from({ length: n }, (_, k) => make(k, MIDNIGHT - 2 * HOUR - (n - 1 - k) * step));
  const task = (prefix, k, t, extra = {}) => ({
    sys_id: sid(prefix, k), number: `${prefix.toUpperCase()}${String(k + 1).padStart(7, '0')}`, short_description: `Item ${k}`, description: '', state: String(1 + (k % 7)), priority: String(1 + (k % 5)), impact: String(1 + (k % 3)), urgency: String(1 + (k % 3)), category: k % 2 ? 'software' : 'hardware',
    active: k % 7 >= 5 ? 'false' : 'true', assigned_to: k % 3 ? sid('usr', k % 500) : '', assignment_group: sid('grp', k % 20), opened_by: sid('usr', (k + 1) % 500),
    opened_at: sn(t - 3 * DAY), closed_at: k % 7 === 6 ? sn(t) : '', sys_created_on: sn(t - 3 * DAY), sys_updated_on: sn(t), ...extra,
  });
  const tables = {
    incident: series(2300, 10 * MINUTE, (k, t) => task('inc', k, t, { caller_id: sid('usr', k % 500), subcategory: 'email', resolved_at: k % 7 >= 5 ? sn(t) : '', close_code: '', reopen_count: '0', problem_id: '' })),
    problem: series(40, 6 * HOUR, (k, t) => task('prb', k, t, { known_error: k % 4 ? 'false' : 'true', resolved_at: '', cause_notes: '' })),
    change_request: series(60, 4 * HOUR, (k, t) => task('chg', k, t, { type: ['normal', 'standard', 'emergency'][k % 3], risk: '3', approval: 'approved', start_date: sn(t + DAY), end_date: sn(t + DAY + 2 * HOUR) })),
    sc_req_item: series(150, HOUR, (k, t) => task('ritm', k, t, { request: sid('req', k), cat_item: sid('cat', k % 9), requested_for: sid('usr', k % 500), stage: 'fulfillment', quantity: '1', price: '1299.00' })),
    sys_user: [
      ...Array.from({ length: 30 }, (_, k) => ({ t: MIDNIGHT - 100 * DAY + k * HOUR, k: 500 + k })),
      ...Array.from({ length: 500 }, (_, k) => ({ t: MIDNIGHT - 2 * HOUR - (499 - k) * 2 * HOUR, k })),
    ].map(({ t, k }) => ({ sys_id: sid('usr', k), user_name: k ? `user${k}` : USER, first_name: `User${k}`, last_name: 'Acme', email: `user${k}@acme.example`, title: 'Engineer', department: sid('dpt', k % 5), manager: '', location: '', active: k % 50 === 49 ? 'false' : 'true', locked_out: 'false', last_login_time: sn(t - DAY), sys_created_on: sn(t - 300 * DAY), sys_updated_on: sn(t) })),
    sys_user_group: series(20, DAY, (k, t) => ({ sys_id: sid('grp', k), name: `Group ${k}`, description: '', email: '', manager: sid('usr', k), parent: '', type: '', active: 'true', sys_created_on: sn(t - 400 * DAY), sys_updated_on: sn(t) })),
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `${USER}:${PASSWORD}`) return fail(401, 'User Not Authenticated', 'Required to provide Auth information');
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Rate limit exceeded' }, status: 'failure' } };
    const m = /^\/api\/now\/table\/(\w+)$/.exec(req.path);
    if (!m || !tables[m[1]]) return fail(400, 'Invalid table', m && m[1]);
    const rows = tables[m[1]];
    const q = req.query.get('sysparm_query') || '';
    const byName = /^user_name=(.+)$/.exec(q);
    if (byName) return { json: { result: rows.filter((r) => r.user_name === byName[1]).map((r) => ({ sys_id: r.sys_id, user_name: r.user_name, name: `${r.first_name} ${r.last_name}` })) } };
    const since = /^sys_updated_on>=(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\^ORDERBYsys_updated_on\^ORDERBYsys_id$/.exec(q);
    if (!since) return fail(400, 'Unexpected query in the recorded API', q);
    if (req.query.get('sysparm_display_value') !== 'false' || req.query.get('sysparm_exclude_reference_link') !== 'true') return fail(400, 'expected raw values');
    const limit = Number(req.query.get('sysparm_limit') || 10000);
    const offset = Number(req.query.get('sysparm_offset') || 0);
    const out = rows.filter((r) => r.sys_updated_on >= since[1]).sort((a, b) => a.sys_updated_on.localeCompare(b.sys_updated_on) || a.sys_id.localeCompare(b.sys_id));
    return { json: { result: out.slice(offset, offset + limit) } };
  };

  return {
    user: USER,
    password: PASSWORD,
    handler,
    // Two old incidents updated and a new one; a new user.
    advance: () => {
      const now = Date.now();
      tables.incident[5].sys_updated_on = sn(now - 30 * MINUTE);
      tables.incident[6].sys_updated_on = sn(now - 20 * MINUTE);
      tables.incident.push(task('inc', 2300, now - 10 * MINUTE, { caller_id: sid('usr', 3) }));
      tables.sys_user.push({ ...tables.sys_user[40], sys_id: sid('usr', 999), user_name: 'new.user', sys_updated_on: sn(now - 5 * MINUTE) });
    },
  };
};

module.exports = { createServiceNowApi, ORIGIN };
