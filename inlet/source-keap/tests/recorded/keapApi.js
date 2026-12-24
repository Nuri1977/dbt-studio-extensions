'use strict';
// Recorded Keap REST API (v1) for the tests, written by hand in the shape of
// Keap's own API documentation (developer.keap.com); NOT captured from a real
// account. Every name, address and order in it is made up.
//
// https://api.infusionsoft.com/crm/rest/v1, signed in with the
// X-Keap-API-Key header (a Personal Access Token or Service Account Key).
// Lists take limit (at most 1000) and offset and answer
// { <name>: [...], count, next, previous }; contacts and orders take since
// (ISO time, by last update). Errors are { message }; one 429 on the way.

const ORIGIN = 'https://api.infusionsoft.com';
const KEY = 'KeapAK-recorded0000000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => new Date(t).toISOString();
const fail = (status, message) => ({ status, json: { message } });

const createKeapApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const contact = (k, t) => ({ id: 10 + k, given_name: `Given${k}`, family_name: 'Customer', middle_name: null, email_addresses: [{ email: `cust${k}@example.com`, field: 'EMAIL1' }], phone_numbers: [], addresses: [], email_status: 'SingleOptIn', email_opted_in: k % 5 !== 0, ScoreValue: String(k % 10), owner_id: 1, company: k % 2 ? { id: 500 + (k % 40), company_name: `Company ${k % 40}` } : null, job_title: '', lead_source_id: 3, source_type: 'API', tag_ids: [91, 92].slice(0, k % 3), custom_fields: [{ id: 4, content: 'Gold' }], date_created: iso(t - 90 * DAY), last_updated: iso(t) });
  const order = (k, t) => ({ id: 9000 + k, title: `Order ${k}`, status: k % 4 ? 'PAID' : 'UNPAID', order_type: 'Online', source_type: 'API', contact: { id: 10 + (k % 2400), email: '', first_name: '', last_name: '' }, total: 49.5 + k, total_paid: k % 4 ? 49.5 + k : 0, total_due: k % 4 ? 0 : 49.5 + k, refund_total: 0, allow_payment: true, order_items: [{ id: k, name: 'Course', quantity: 1, price: 49.5 + k }], shipping_information: null, lead_affiliate_id: 0, sales_affiliate_id: 0, order_date: iso(t), creation_date: iso(t), modification_date: iso(t) });
  // 2,400 contacts updated every 15 minutes (60 more updated three years
  // ago, before the start date); 350 orders every two hours.
  const contacts = [...Array.from({ length: 60 }, (_, k) => contact(5000 + k, MIDNIGHT - 1100 * DAY + k * HOUR)), ...Array.from({ length: 2400 }, (_, k) => contact(k, at(2400, 15 * MINUTE, k)))];
  const orders = Array.from({ length: 350 }, (_, k) => order(k, at(350, 2 * HOUR, k)));
  const data = {
    me: { email: 'ada@acme.example', family_name: 'Lovelace', given_name: 'Ada', global_user_id: 42, infusionsoft_id: 'ab123.infusionsoft.com', preferred_name: 'Ada', sub: '42' },
    companies: Array.from({ length: 40 }, (_, k) => ({ id: 500 + k, company_name: `Company ${k}`, email_address: `info@c${k}.example`, email_status: 'Unconfirmed', email_opted_in: false, website: `https://c${k}.example`, phone_number: { number: '555-0100', type: 'Work' }, address: { line1: '1 Main St', locality: 'Phoenix', country_code: 'USA' }, custom_fields: [] })),
    opportunities: Array.from({ length: 75 }, (_, k) => ({ id: 700 + k, opportunity_title: `Opportunity ${k}`, contact: { id: 10 + k, first_name: '', last_name: '' }, user: { id: 1, first_name: 'Ada', last_name: 'Lovelace' }, stage: { id: 2 + (k % 5), name: `Stage ${k % 5}`, details: {} }, projected_revenue_low: 100, projected_revenue_high: 500, estimated_close_date: '2027-01-15T00:00:00.000Z', next_action_date: null, next_action_notes: '', opportunity_notes: '', date_created: '2026-06-01T10:00:00.000Z', last_updated: '2026-11-01T10:00:00.000Z' })),
    products: Array.from({ length: 14 }, (_, k) => ({ id: 30 + k, product_name: `Product ${k}`, product_desc: '', product_short_desc: '', product_price: 19 + k, sku: `SKU-${k}`, active: k !== 13, url: '', subscription_only: k === 2, product_options: [], subscription_plans: k === 2 ? [{ id: 1, frequency: 1, cycle_type: 'MONTH', plan_price: 19 }] : [] })),
    tags: Array.from({ length: 25 }, (_, k) => ({ id: 90 + k, name: `Tag ${k}`, description: '', category: { id: 1 + (k % 3), name: `Category ${k % 3}` } })),
  };

  const list = (req, rows, key) => {
    const limit = Number(req.query.get('limit') || 1000);
    if (limit > 1000) return fail(400, 'limit must be at most 1000');
    const offset = Number(req.query.get('offset') || 0);
    const items = rows.slice(offset, offset + limit);
    return { json: { [key]: items, count: rows.length, next: `${ORIGIN}${req.path}?limit=${limit}&offset=${offset + limit}`, previous: `${ORIGIN}${req.path}?limit=${limit}&offset=${Math.max(0, offset - limit)}` } };
  };
  const since = (req, rows, field) => {
    const s = req.query.get('since');
    if (s && Number.isNaN(Date.parse(s))) return null;
    return rows.filter((r) => !s || r[field] >= new Date(s).toISOString());
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers['x-keap-api-key'] !== KEY) return fail(401, 'Invalid Access Token');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Quota exceeded' } };
    const p = req.path.replace(/^\/crm\/rest\/v1/, '');
    if (p === '/oauth/connect/userinfo') return { json: data.me };
    if (p === '/contacts' || p === '/orders') {
      const field = p === '/contacts' ? 'last_updated' : 'modification_date';
      const rows = since(req, p === '/contacts' ? contacts : orders, field);
      if (!rows) return fail(400, 'since: invalid date');
      return list(req, rows.sort((a, b) => a[field].localeCompare(b[field])), p.slice(1));
    }
    if (data[p.slice(1)]) return list(req, data[p.slice(1)], p.slice(1));
    return fail(404, `Not found: ${p}`);
  };

  return {
    key: KEY,
    handler,
    // Two contacts updated and a new one; an order paid.
    advance: () => {
      const now = Date.now();
      contacts[100].last_updated = iso(now - 30 * MINUTE);
      contacts[101].last_updated = iso(now - 20 * MINUTE);
      contacts.push(contact(9999, now - 10 * MINUTE));
      Object.assign(orders[0], { status: 'PAID', total_paid: 49.5, total_due: 0, modification_date: iso(now - 5 * MINUTE) });
    },
  };
};

module.exports = { createKeapApi, ORIGIN };
