'use strict';
// Recorded Dialpad API (v2) for the tests, written by hand in the shape of
// Dialpad's own API documentation (developers.dialpad.com); NOT captured
// from a real company. Every name, number and call in it is made up.
//
// https://dialpad.com/api/v2, signed in with a bearer API key. Lists take
// limit and cursor and answer { items: [...], cursor } with no cursor on
// the last page. Calls (GET /call) take started_after (milliseconds since
// 1970, exclusive) and at most 50 to a page; their times are milliseconds
// as text. IDs are numbers as text. Errors are { error: { code, message } };
// one 429 on the way.

const ORIGIN = 'https://dialpad.com';
const KEY = 'recorded-dialpad-key-000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const fail = (status, message) => ({ status, json: { error: { code: status, message } } });
const enc = (n) => Buffer.from(`offset:${n}`).toString('base64');
const dec = (c) => Number(Buffer.from(c, 'base64').toString().replace('offset:', ''));

const createDialpadApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const call = (k, t) => ({ call_id: String(6000000000 + k), master_call_id: String(6000000000 + k), entry_point_call_id: null, direction: k % 2 ? 'inbound' : 'outbound', state: k % 7 === 0 ? 'missed' : 'hangup', date_started: String(t), date_rang: String(t + 1000), date_connected: k % 7 ? String(t + 6000) : null, date_ended: String(t + 6000 + (k % 300) * 1000), duration: 6000 + (k % 300) * 1000, total_duration: (k % 300) * 1000, external_number: `+1415555${String(k % 10000).padStart(4, '0')}`, internal_number: '+14155550100', target: { id: String(5100 + (k % 10)), type: 'user', name: '', email: '', phone: '' }, contact: { id: String(7000 + (k % 80)), type: 'shared', name: '', email: '', phone: '' }, group_id: null, was_recorded: k % 3 === 0, is_transferred: false, mos_score: 4.3, labels: k % 5 ? [] : ['escalated'], csat_score: null });
  // A call every hour for 25 days, the newest two hours before UTC
  // midnight (600), and 30 more 40 days ago, before the start date.
  const list = [...Array.from({ length: 30 }, (_, k) => call(9000 + k, MIDNIGHT - 40 * DAY + k * HOUR)), ...Array.from({ length: 600 }, (_, k) => call(k, MIDNIGHT - 2 * HOUR - (599 - k) * HOUR))];
  const data = {
    company: { id: '4000', name: 'Acme Inc', domain: 'acme.example', state: 'active' },
    users: Array.from({ length: 140 }, (_, k) => ({ id: String(5100 + k), first_name: `User${k}`, last_name: 'Acme', display_name: `User${k} Acme`, emails: [`u${k}@acme.example`], phone_numbers: [`+1415555${String(1000 + k)}`], office_id: String(4100 + (k % 2)), company_id: '4000', state: k % 25 === 24 ? 'suspended' : 'active', is_admin: k < 2, is_super_admin: k === 0, license: 'talk', timezone: 'US/Pacific', language: 'en', job_title: '', date_added: '2024-03-01T10:00:00.000000', date_active: '2026-12-01T10:00:00.000000' })),
    offices: [{ id: '4100', name: 'San Francisco', office_id: '4100', country: 'us', timezone: 'US/Pacific', state: 'active', is_primary_office: true, phone_numbers: ['+14155550100'], e911_address: { city: 'San Francisco' } }, { id: '4101', name: 'Berlin', office_id: '4101', country: 'de', timezone: 'Europe/Berlin', state: 'active', is_primary_office: false, phone_numbers: [], e911_address: null }],
    departments: Array.from({ length: 4 }, (_, k) => ({ id: String(4200 + k), name: `Department ${k}`, office_id: '4100', state: 'active', phone_numbers: [], group_description: '' })),
    callcenters: Array.from({ length: 3 }, (_, k) => ({ id: String(4300 + k), name: `Support ${k}`, office_id: '4100', state: 'active', phone_numbers: [`+1415555020${k}`], ring_seconds: 30, advanced_settings: { max_wait_time: 600 } })),
    numbers: Array.from({ length: 160 }, (_, k) => ({ number: `+1415555${String(1000 + k)}`, status: k < 140 ? 'user' : 'available', type: 'local', target_id: k < 140 ? String(5100 + k) : null, target_type: k < 140 ? 'user' : null, office_id: '4100', company_id: '4000', area_code: '415' })),
    contacts: Array.from({ length: 80 }, (_, k) => ({ id: String(7000 + k), first_name: `Client${k}`, last_name: 'Person', display_name: `Client${k} Person`, company_name: `Client Co ${k % 9}`, job_title: '', type: 'shared', emails: [`client${k}@example.com`], phones: [`+1212555${String(1000 + k)}`], owner_id: null })),
  };

  const page = (req, rows, max = 1000) => {
    const limit = Number(req.query.get('limit') || 100);
    if (limit > max) return fail(400, `limit must be at most ${max}`);
    const at = req.query.get('cursor') ? dec(req.query.get('cursor')) : 0;
    const items = rows.slice(at, at + limit);
    const out = { items };
    if (at + limit < rows.length) out.cursor = enc(at + limit);
    return { json: out };
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${KEY}`) return fail(401, 'Invalid API key');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 429, message: 'Rate limit exceeded' } } };
    const p = req.path.replace(/^\/api\/v2/, '');
    if (p === '/company') return { json: data.company };
    if (p === '/call') {
      const after = Number(req.query.get('started_after'));
      if (!Number.isFinite(after) || after < 1e11) return fail(400, 'started_after must be milliseconds since 1970');
      return page(req, list.filter((c) => Number(c.date_started) > after).sort((a, b) => a.date_started.localeCompare(b.date_started)), 50);
    }
    if (data[p.slice(1)]) return page(req, data[p.slice(1)]);
    return fail(404, `Not found: ${p}`);
  };

  return {
    key: KEY,
    handler,
    // Two new calls; a new contact.
    advance: () => {
      const now = Date.now();
      list.push(call(5000, now - 30 * MINUTE), call(5001, now - 10 * MINUTE));
      data.contacts.push({ ...data.contacts[0], id: '7999', first_name: 'New' });
    },
  };
};

module.exports = { createDialpadApi, ORIGIN };
