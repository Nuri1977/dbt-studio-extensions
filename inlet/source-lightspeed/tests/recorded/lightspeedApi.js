'use strict';
// Recorded Lightspeed Retail (X-Series) API 2.0 (<store>.retail.lightspeed.app/api/2.0)
// for the tests, written by hand from Lightspeed's X-Series API reference
// (x-series-api.lightspeedhq.com), in the shape it documents. NOT captured
// from a real store: every record here is sample data made up for the tests.
//
// Bearer personal token; a wrong one is a 401 { error }. Lists answer
// { data: [...], version: { min, max } } and take after (a version) and
// page_size; every change gives an object a new, larger version, and the next
// page is asked for with after=version.max until data is empty. deleted=true
// also returns deleted objects (with deleted_at). One 429.

const ORIGIN = 'https://acme.retail.lightspeed.app';
const TOKEN = 'lsxs_pt_recordedtoken000000001';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');

const createLightspeedApi = () => {
  let calls = 0;
  let version = 1000;
  const v = () => { version += 1; return version; };
  const outlets = ['Main Street', 'Harbour'].map((name, k) => ({ id: `out-${k}`, name, time_zone: 'Pacific/Auckland', default_tax_id: 'tax-1', currency: 'NZD', currency_symbol: '$', physical_city: 'Auckland', physical_country_id: 'NZ', deleted_at: null, version: v() }));
  const users = Array.from({ length: 4 }, (_, k) => ({ id: `usr-${k}`, username: `user${k}`, display_name: `User ${k}`, email: `user${k}@example.com`, account_type: k ? 'cashier' : 'admin', restricted_outlet_ids: k > 1 ? ['out-1'] : [], created_at: iso(T0), updated_at: iso(T0), deleted_at: null, version: v() }));
  const product = (k, at) => ({ id: `prd-${k}`, name: `Product ${k}`, handle: `product-${k}`, sku: `SKU${10000 + k}`, description: '', active: k !== 89, is_active: k !== 89, has_variants: false, variant_parent_id: null, supply_price: 4.5, price_excluding_tax: 10 + (k % 9), brand_id: `brd-${k % 4}`, supplier_id: `sup-${k % 3}`, product_type_id: null, tags: k % 5 ? [] : ['summer'], created_at: iso(at), updated_at: iso(at), deleted_at: null, version: v() });
  const customer = (k, at) => ({ id: `cus-${k}`, customer_code: `C${1000 + k}`, first_name: `First${k}`, last_name: `Last${k}`, email: `shopper${k}@example.com`, company_name: null, customer_group_id: 'grp-all', enable_loyalty: k % 2 === 0, loyalty_balance: k % 2 ? 0 : 12.5, balance: 0, year_to_date: 100 + k, created_at: iso(at), updated_at: iso(at), deleted_at: null, version: v() });
  const sale = (k, at) => ({ id: `sal-${k}`, outlet_id: `out-${k % 2}`, register_id: `reg-${k % 2}`, user_id: `usr-${k % 4}`, customer_id: k % 3 ? null : `cus-${k % 70}`, invoice_number: String(5000 + k), status: k % 25 ? 'CLOSED' : 'VOIDED', state: k % 25 ? 'closed' : 'voided', total_price: 20 + (k % 9), total_tax: 3, total_loyalty: 0, note: '', sale_date: iso(at), line_items: [{ id: `ln-${k}`, product_id: `prd-${k % 90}`, quantity: 1, price: 20 + (k % 9) }], payments: [{ id: `pay-${k}`, name: k % 2 ? 'Cash' : 'Card', amount: 23 + (k % 9) }], created_at: iso(at), updated_at: iso(at), deleted_at: null, version: v() });
  const data = { outlets, users };
  data.products = Array.from({ length: 90 }, (_, k) => product(k, T0 + k * 3600000));
  data.customers = Array.from({ length: 70 }, (_, k) => customer(k, T0 + k * 7200000));
  data.inventory = [];
  data.products.forEach((p, k) => outlets.forEach((o) => data.inventory.push({ id: `inv-${k}-${o.id}`, product_id: p.id, outlet_id: o.id, inventory_level: 20 - (k % 7), current_amount: 20 - (k % 7), reorder_point: 5, reorder_amount: 10, average_cost: 4.5, deleted_at: null, version: v() })));
  data.sales = Array.from({ length: 320 }, (_, k) => sale(k, T0 + k * 1800000));
  data.customers[69] = { ...data.customers[69], deleted_at: iso(T0 + 86400000 * 10), version: v() };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: 'Unauthorized', status: 401 } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    const p = req.path.replace(/^\/api\/2\.0\//, '');
    if (!data[p]) return { status: 404, json: { error: 'Not Found' } };
    const after = Number(req.query.get('after') ?? 0);
    const size = Number(req.query.get('page_size') ?? 50);
    if (!(size >= 1 && size <= 10000)) return { status: 400, json: { error: 'page_size out of range' } };
    let rows = data[p].filter((r) => r.version > after).sort((a, b) => a.version - b.version);
    if (req.query.get('deleted') !== 'true') rows = rows.filter((r) => !r.deleted_at);
    const page = rows.slice(0, size);
    return { json: { data: page, version: page.length ? { min: page[0].version, max: page[page.length - 1].version } : null } };
  };
  return {
    token: TOKEN,
    handler,
    // Three new sales, a product's price changed, a new customer.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.sales.push(sale(320 + k, now - (3 - k) * 60000));
      data.products[4] = { ...data.products[4], price_excluding_tax: 99, updated_at: iso(now), version: v() };
      data.customers.push(customer(70, now));
    },
  };
};

module.exports = { createLightspeedApi, ORIGIN };
