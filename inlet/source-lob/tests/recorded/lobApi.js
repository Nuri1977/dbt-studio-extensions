'use strict';
// Recorded Lob API (v1) for the tests, written by hand in the shape of Lob's
// API reference (docs.lob.com); NOT captured from a real account. Every name
// and address in it is made up.
//
// Basic auth with the API key as user name on https://api.lob.com/v1. Lists
// answer { data, object: 'list', next_url, count } and take limit (100 at
// most) and after. Errors are { error: { message, status_code } }; one 429.

const ORIGIN = 'https://api.lob.com';
const KEY = 'test_lobkey123';
const t = '2026-11-02T09:00:00.000Z';
const st = { metadata: {}, date_created: t, date_modified: t, deleted: false };

const createLobApi = () => {
  let calls = 0;
  const addresses = Array.from({ length: 130 }, (_, k) => ({ id: `adr_${1000 + k}`, object: 'address', description: null, name: `Pat ${k}`, company: null, email: null, phone: null, address_line1: `${k} Main St`, address_line2: null, address_city: 'Springfield', address_state: 'IL', address_zip: '62701', address_country: 'UNITED STATES', recipient_moved: false, ...st }));
  const piece = (prefix, k, extra) => ({ id: `${prefix}_${2000 + k}`, description: `Mail ${k}`, to: { id: `adr_${1000 + k}` }, from: { id: 'adr_1000' }, mail_type: 'usps_first_class', send_date: t, expected_delivery_date: '2026-11-06', carrier: 'USPS', tracking_number: null, tracking_events: [], url: `https://lob-assets.example/${prefix}_${k}.pdf`, campaign_id: null, use_type: 'marketing', ...extra, ...st });
  const postcards = Array.from({ length: 12 }, (_, k) => piece('psc', k, { size: '4x6' }));
  const letters = Array.from({ length: 7 }, (_, k) => piece('ltr', k, { color: k % 2 === 0, double_sided: true, address_placement: 'top_first_page', return_envelope: false, extra_service: null, page_count: 1 }));
  const checks = Array.from({ length: 3 }, (_, k) => piece('chk', k, { amount: 25.5 + k, check_number: 10000 + k, memo: 'Refund', bank_account: { id: 'bank_9' } }));
  const selfMailers = Array.from({ length: 2 }, (_, k) => piece('sfm', k, { size: '6x18_bifold' }));
  const templates = [{ id: 'tmpl_1', description: 'Welcome card', published_version: { id: 'vrsn_1' }, ...st }];
  const all = { addresses, postcards, letters, checks, self_mailers: selfMailers, templates };
  const good = `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`;
  const handler = (req) => {
    if (req.headers.authorization !== good) return { status: 401, json: { error: { message: 'Your API key is not valid. Please sign up on lob.com to get a valid api key.', status_code: 401 } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Too many requests', status_code: 429 } } };
    const rows = all[req.path.replace('/v1/', '')];
    if (!rows) return { status: 404, json: { error: { message: 'Not found', status_code: 404 } } };
    const limit = Math.min(Number(req.query.get('limit') || 10), 100);
    const after = Number(req.query.get('after') || 0);
    const next = after + limit < rows.length ? `${ORIGIN}${req.path}?limit=${limit}&after=${after + limit}` : null;
    return { json: { data: rows.slice(after, after + limit), object: 'list', next_url: next, previous_url: null, count: Math.min(limit, rows.length - after) } };
  };
  return { key: KEY, handler, advance: () => templates.push({ id: 'tmpl_2', description: 'Reminder letter', published_version: { id: 'vrsn_2' }, ...st }) };
};

module.exports = { createLobApi, ORIGIN };
