'use strict';
// Recorded Invoice Ninja API (v5) for the tests, written by hand in the shape
// of Invoice Ninja's API reference (api-docs.invoicing.co); NOT captured from
// a real company. Every name and amount in it is made up.
//
// X-API-TOKEN header (and X-Requested-With). Lists take page and per_page and
// updated_at (seconds: records changed at or after it), and answer
// { data: [...], meta: { pagination: { total, count, per_page, current_page,
// total_pages, links } } }. Ids are hashed text; times are seconds. Errors are
// { message }; one 429 on the way.

const ORIGIN = 'https://invoicing.co';
const TOKEN = 'recorded-invoice-ninja-token';
const HOUR = 3600;
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const hid = (n) => `Hd${n.toString(36).padStart(6, '0')}`;

const createInvoiceNinjaApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / 86400000) * 86400;
  const stamp = (t) => ({ is_deleted: false, archived_at: 0, created_at: t - 20 * 24 * HOUR, updated_at: t });
  const make = {
    clients: (k, t) => ({ id: hid(1000 + k), number: String(k + 1).padStart(4, '0'), name: `Client ${k}`, display_name: `Client ${k}`, website: '', vat_number: '', country_id: '840', balance: k % 3 ? 0 : 120.5, paid_to_date: 300, credit_balance: 0, group_settings_id: '', assigned_user_id: '', ...stamp(t) }),
    invoices: (k, t) => ({ id: hid(5000 + k), number: `INV-${String(k + 1).padStart(5, '0')}`, client_id: hid(1000 + (k % 80)), status_id: String([2, 4, 3, 1][k % 4]), date: day(t), due_date: day(t + 30 * 24 * HOUR), po_number: '', amount: 100 + k, balance: k % 4 === 1 ? 0 : 100 + k, paid_to_date: k % 4 === 1 ? 100 + k : 0, discount: 0, total_taxes: 0, is_amount_discount: false, recurring_id: '', line_items: [{ product_key: 'Hours', quantity: 2, cost: 50 + k / 2 }], ...stamp(t) }),
    quotes: (k, t) => ({ id: hid(7000 + k), number: `Q-${k + 1}`, client_id: hid(1000 + (k % 80)), status_id: String([2, 3, 4][k % 3]), date: day(t), due_date: day(t + 14 * 24 * HOUR), amount: 200 + k, balance: 200 + k, invoice_id: '', line_items: [], ...stamp(t) }),
    payments: (k, t) => ({ id: hid(9000 + k), number: String(k + 1), client_id: hid(1000 + (k % 80)), status_id: '4', type_id: '1', date: day(t), amount: 100 + k, applied: 100 + k, refunded: 0, transaction_reference: `tx${k}`, currency_id: '1', invoices: [{ invoice_id: hid(5000 + k), amount: 100 + k }], ...stamp(t) }),
    expenses: (k, t) => ({ id: hid(11000 + k), number: String(k + 1), client_id: '', vendor_id: hid(13000 + (k % 5)), category_id: hid(15000 + (k % 3)), date: day(t), amount: 15 + k, currency_id: '1', payment_date: day(t), should_be_invoiced: k % 4 === 0, invoice_id: '', public_notes: '', ...stamp(t) }),
  };
  // Clients every 9 hours, invoices every 2 hours, quotes every 12, payments
  // every 4, expenses every 10; the newest two hours before midnight.
  const plan = { clients: [80, 9], invoices: [450, 2], quotes: [40, 12], payments: [200, 4], expenses: [60, 10] };
  const data = Object.fromEntries(Object.entries(plan).map(([key, [n, h]]) => [key, Array.from({ length: n }, (_, k) => make[key](k, MIDNIGHT - 2 * HOUR - (n - 1 - k) * h * HOUR))]));
  data.products = Array.from({ length: 12 }, (_, k) => ({ id: hid(17000 + k), product_key: `Product ${k}`, notes: '', cost: 5 + k, price: 10 + k, quantity: 1, in_stock_quantity: 0, tax_name1: '', tax_rate1: 0, ...stamp(MIDNIGHT - 10 * 24 * HOUR) }));

  const handler = (req) => {
    if (req.headers['x-api-token'] !== TOKEN) return { status: 403, json: { message: 'Invalid token' } };
    if (req.headers['x-requested-with'] !== 'XMLHttpRequest') return { status: 400, json: { message: 'Missing X-Requested-With' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Attempts.' } };
    const key = req.path.replace(/^\/api\/v1\//, '');
    if (!data[key]) return { status: 404, json: { message: 'Not found' } };
    const per = Number(req.query.get('per_page') || 20);
    const page = Number(req.query.get('page') || 1);
    let rows = data[key];
    const since = req.query.get('updated_at');
    if (since) {
      if (!/^\d+$/.test(since)) return { status: 422, json: { message: 'The updated at must be a number.' } };
      rows = rows.filter((r) => r.updated_at >= Number(since));
    }
    const pages = Math.max(1, Math.ceil(rows.length / per));
    return { json: { data: rows.slice((page - 1) * per, page * per), meta: { pagination: { total: rows.length, count: Math.min(per, Math.max(0, rows.length - (page - 1) * per)), per_page: per, current_page: page, total_pages: pages, links: page < pages ? { next: `${ORIGIN}${req.path}?page=${page + 1}` } : [] } } } };
  };

  return {
    token: TOKEN,
    handler,
    // An invoice paid; a new client, quote, payment and expense.
    advance: () => {
      const now = Math.floor(Date.now() / 1000);
      Object.assign(data.invoices[448], { status_id: '4', balance: 0, paid_to_date: 548, updated_at: now });
      data.clients.push(make.clients(80, now));
      data.quotes.push(make.quotes(40, now));
      data.payments.push(make.payments(200, now));
      data.expenses.push(make.expenses(60, now));
    },
  };
};

module.exports = { createInvoiceNinjaApi, ORIGIN };
