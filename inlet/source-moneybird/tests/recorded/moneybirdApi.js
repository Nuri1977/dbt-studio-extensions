'use strict';
// Recorded Moneybird API (v2) for the tests, written by hand in the shape of
// Moneybird's API reference (developer.moneybird.com); NOT captured from a
// real administration. Every name in it is made up.
//
// Bearer token on https://moneybird.com/api/v2/{administration_id}. Lists
// answer a bare JSON array, take page and per_page (at most 100) and give the
// next page in a Link header. Ids are long numbers sent as text. Errors are
// { error }; one 429.

const ORIGIN = 'https://moneybird.com';
const TOKEN = 'moneybird_recorded_token';
const ADMIN = '123456789012345678';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createMoneybirdApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const stamp = (k) => ({ created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) });
  const contacts = Array.from({ length: 120 }, (_, k) => ({ id: `400000000000000${1000 + k}`, company_name: `Firm ${k}`, firstname: 'Sam', lastname: `Visser ${k}`, email: `sam${k}@firms.example`, phone: '', city: 'Utrecht', country: 'NL', customer_id: String(k + 1), tax_number: '', sales_invoices_url: `https://moneybird.com/${ADMIN}/sales_invoices/x${k}`, ...stamp(k) }));
  const invoices = [];
  const addInvoice = (k) => invoices.push({ id: `410000000000000${1000 + k}`, invoice_id: `2026-${String(k + 1).padStart(4, '0')}`, contact_id: contacts[k % 120].id, state: k % 4 ? 'paid' : 'open', invoice_date: day(T0 + k * HOUR), due_date: day(T0 + (k + 336) * HOUR), currency: 'EUR', total_price_excl_tax: '100.0', total_price_incl_tax: '121.0', total_unpaid: k % 4 ? '0.0' : '121.0', paid_at: k % 4 ? day(T0 + k * HOUR) : null, details: [{ id: `d${k}`, description: 'Consulting', price: '100.0', amount: '1' }], ...stamp(k) });
  for (let k = 0; k < 30; k += 1) addInvoice(k);
  const estimates = [{ id: '420000000000000001', estimate_id: '2026-0001', contact_id: contacts[0].id, state: 'accepted', estimate_date: day(T0), due_date: day(T0 + 336 * HOUR), currency: 'EUR', total_price_excl_tax: '500.0', total_price_incl_tax: '605.0', accepted_at: iso(T0 + HOUR), ...stamp(0) }];
  const purchases = [{ id: '430000000000000001', reference: 'INV-88', contact_id: contacts[1].id, state: 'paid', date: day(T0), due_date: day(T0), currency: 'EUR', total_price_excl_tax: '40.0', total_price_incl_tax: '48.4', paid_at: day(T0), ...stamp(0) }];
  const products = [{ id: '440000000000000001', description: 'Consulting hour', title: 'Hour', identifier: 'HR', price: '100.0', currency: 'EUR', tax_rate_id: '450000000000000001', ledger_account_id: '460000000000000001', ...stamp(0) }];
  const ledgers = [{ id: '460000000000000001', name: 'Revenue', account_type: 'revenue', account_id: '8000', parent_id: null, ...stamp(0) }];
  const taxRates = [{ id: '450000000000000001', name: '21% btw', percentage: '21.0', tax_rate_type: 'sales_invoice', country: null, active: true, ...stamp(0) }];
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: 'Token is invalid', symbolic: { token: 'invalid' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    if (req.path === '/api/v2/administrations.json') return { json: [{ id: ADMIN, name: 'Firm BV', currency: 'EUR' }] };
    const prefix = `/api/v2/${ADMIN}/`;
    const all = req.path.startsWith(prefix) && { 'contacts.json': contacts, 'sales_invoices.json': invoices, 'estimates.json': estimates, 'documents/purchase_invoices.json': purchases, 'products.json': products, 'ledger_accounts.json': ledgers, 'tax_rates.json': taxRates }[req.path.slice(prefix.length)];
    if (!all) return { status: 404, json: { error: 'Not found' } };
    const per = Math.min(Number(req.query.get('per_page') || 50), 100);
    const page = Number(req.query.get('page') || 1);
    const headers = {};
    if (page * per < all.length) headers.link = `<${ORIGIN}${req.path}?page=${page + 1}&per_page=${per}>; rel="next"`;
    return { headers, json: all.slice((page - 1) * per, page * per) };
  };
  return { token: TOKEN, admin: ADMIN, handler, advance: () => addInvoice(30) };
};

module.exports = { createMoneybirdApi, ORIGIN };
