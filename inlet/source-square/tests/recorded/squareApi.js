'use strict';
// Recorded Square API (v2) for the tests, in the shape of Square's API
// reference: a bearer access token and the Square-Version header on
// connect.squareup.com/v2. Locations; payments (GET, by location, with the
// main location when location_id is left out, begin_time on created_at,
// updated_at_begin_time, sort_field and sort_order, limit at most 100);
// refunds (GET, every location, begin_time and updated_at_begin_time);
// orders (POST search, location_ids (at most 10), an updated_at
// date_time_filter, a sort whose field must match the filter, limit at most
// 1000); customers (POST search, an updated_at filter, limit 1 to 100);
// catalog (POST search, object_types, include_deleted_objects, begin_time
// (objects changed after it, not at it), at most 100 objects a page here);
// team members (POST search); invoices (GET, location_id required, limit
// at most 200); inventory counts (POST batch-retrieve, updated_after).
// Cursors are opaque and only good for the query they came from; errors as
// { errors: [{ category, code, detail, field }] }, a refused token as 401
// UNAUTHORIZED, and one 429 RATE_LIMITED. Not captured from a real account.

const TOKEN = 'recorded-square-token';
const VERSION = '2026-11-18';
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const money = (amount, currency = 'USD') => ({ amount, currency });
const LOCATIONS = ['LREC0000MAIN', 'LREC0001SHOP', 'LREC0002OLD0'];

const fail = (status, category, code, detail, field) => ({ status, json: { errors: [{ category, code, detail, ...(field ? { field } : {}) }] } });
const bad = (code, detail, field) => fail(400, 'INVALID_REQUEST_ERROR', code, detail, field);

// A page of a list: the cursor is the offset and a fingerprint of the query.
const pageOf = (rows, size, cursor, query) => {
  const fingerprint = Buffer.from(JSON.stringify(query)).toString('base64').slice(-16);
  let offset = 0;
  if (cursor) {
    let parsed;
    try {
      parsed = JSON.parse(Buffer.from(cursor, 'base64').toString());
    } catch (e) {
      parsed = null;
    }
    if (!parsed || parsed.q !== fingerprint) return { error: bad('INVALID_CURSOR', 'The cursor is not valid for this query.', 'cursor') };
    offset = parsed.o;
  }
  const out = rows.slice(offset, offset + size);
  const next = offset + size < rows.length ? Buffer.from(JSON.stringify({ o: offset + size, q: fingerprint })).toString('base64') : undefined;
  return { out, next };
};

const createSquareApi = () => {
  let locations;
  let payments;
  let refunds;
  let orders;
  let customers;
  let catalog;
  let teamMembers;
  let invoices;
  let counts;
  let calls = 0;

  const payment = (k, location, at) => {
    const cash = k % 7 === 0;
    const amount = 500 + (k % 50) * 125;
    const tip = k % 3 ? 0 : 100;
    return {
      id: `PREC${String(location).padStart(2, '0')}${String(k).padStart(8, '0')}`,
      created_at: iso(at),
      updated_at: iso(at + 10 * MIN),
      amount_money: money(amount),
      tip_money: money(tip),
      total_money: money(amount + tip),
      approved_money: money(amount + tip),
      processing_fee: cash ? [] : [{ effective_at: iso(at + 2 * MIN), type: 'INITIAL', amount_money: money(Math.round((amount + tip) * 0.026) + 10) }],
      status: k % 31 === 0 ? 'FAILED' : 'COMPLETED',
      delay_duration: 'PT168H',
      source_type: cash ? 'CASH' : 'CARD',
      ...(cash
        ? { cash_details: { buyer_supplied_money: money(amount + tip + 500), change_back_money: money(500) } }
        : { card_details: { status: k % 31 === 0 ? 'FAILED' : 'CAPTURED', card: { card_brand: ['VISA', 'MASTERCARD', 'AMERICAN_EXPRESS'][k % 3], last_4: String(1000 + (k % 9000)).slice(-4), exp_month: 1 + (k % 12), exp_year: 2028, card_type: 'CREDIT', prepaid_type: 'NOT_PREPAID', bin: '411111' }, entry_method: k % 2 ? 'EMV' : 'KEYED', cvv_status: 'CVV_ACCEPTED', avs_status: 'AVS_ACCEPTED', statement_description: 'SQ *ROSETTA CAFE' } }),
      location_id: LOCATIONS[location],
      order_id: `OREC${String(location).padStart(2, '0')}${String(k).padStart(8, '0')}`,
      reference_id: k % 4 === 0 ? `ref-${k}` : undefined,
      customer_id: k % 5 === 0 ? `CREC${String(k % 240).padStart(8, '0')}` : undefined,
      team_member_id: `TMREC${String(k % 14).padStart(6, '0')}`,
      receipt_number: `PR${String(k).padStart(2, '0')}`.slice(0, 4),
      receipt_url: `https://squareup.com/receipt/preview/PREC${String(location).padStart(2, '0')}${String(k).padStart(8, '0')}`,
      note: k % 9 === 0 ? 'Window table' : undefined,
      buyer_email_address: k % 5 === 0 ? `buyer${k}@example.com` : undefined,
      delay_action: 'CANCEL',
      application_details: { square_product: 'SQUARE_POS', application_id: 'sq0idp-recorded' },
      version_token: `v${k}`,
    };
  };

  const order = (k, location, at, state = null) => ({
    id: `OREC${String(location).padStart(2, '0')}${String(k).padStart(8, '0')}`,
    location_id: LOCATIONS[location],
    reference_id: k % 6 === 0 ? `table-${k % 20}` : undefined,
    source: { name: k % 4 ? 'Square Point of Sale' : 'Online store' },
    customer_id: k % 5 === 0 ? `CREC${String(k % 240).padStart(8, '0')}` : undefined,
    line_items: [{ uid: `li-${k}`, name: `Coffee ${k % 8}`, quantity: String(1 + (k % 3)), catalog_object_id: `IVREC${String(k % 180).padStart(6, '0')}`, base_price_money: money(350), gross_sales_money: money(350 * (1 + (k % 3))), total_tax_money: money(28), total_discount_money: money(0), total_money: money(350 * (1 + (k % 3)) + 28) }],
    taxes: [{ uid: 'tax-1', name: 'Sales tax', percentage: '8.0', type: 'ADDITIVE', scope: 'ORDER' }],
    fulfillments: k % 4 ? [] : [{ uid: `f-${k}`, type: 'PICKUP', state: 'COMPLETED' }],
    tenders: [{ id: `t-${k}`, type: 'CARD', amount_money: money(350 * (1 + (k % 3)) + 28) }],
    net_amounts: { total_money: money(350 * (1 + (k % 3)) + 28), tax_money: money(28), discount_money: money(0), tip_money: money(0), service_charge_money: money(0) },
    total_money: money(350 * (1 + (k % 3)) + 28),
    total_tax_money: money(28),
    total_discount_money: money(0),
    total_tip_money: money(0),
    total_service_charge_money: money(0),
    created_at: iso(at),
    updated_at: iso(at + 2 * MIN),
    closed_at: (state || (k % 10 ? 'COMPLETED' : 'OPEN')) === 'COMPLETED' ? iso(at + 2 * MIN) : undefined,
    state: state || (k % 10 ? 'COMPLETED' : 'OPEN'),
    version: 3,
    ticket_name: k % 6 === 0 ? `Table ${k % 20}` : undefined,
    metadata: k % 8 === 0 ? { channel: 'kiosk' } : undefined,
  });

  const customer = (k, at) => ({
    id: `CREC${String(k).padStart(8, '0')}`,
    created_at: iso(at),
    updated_at: iso(at + HOUR),
    given_name: 'Guest',
    family_name: String(k),
    nickname: k % 10 === 0 ? `Regular ${k}` : undefined,
    company_name: k % 12 === 0 ? 'Rosetta Labs' : undefined,
    email_address: `guest${k}@example.com`,
    phone_number: `+3897000${String(k).padStart(4, '0')}`,
    address: { address_line_1: `${k} Partizanska`, locality: 'Skopje', postal_code: '1000', country: 'MK' },
    reference_id: k % 4 === 0 ? `crm-${k}` : undefined,
    note: k % 15 === 0 ? 'Prefers oat milk' : undefined,
    preferences: { email_unsubscribed: k % 9 === 0 },
    creation_source: ['DIRECTORY', 'THIRD_PARTY', 'INSTANT_PROFILE'][k % 3],
    group_ids: k % 5 === 0 ? ['GREC0001'] : [],
    segment_ids: [],
    version: 1,
  });

  const catalogObject = (k, type, at, extra = {}) => {
    const data = {
      ITEM: { name: `Coffee ${k}`, description: 'Fresh', category_id: `CATREC${String(k % 10).padStart(4, '0')}`, product_type: 'REGULAR', variations: [] },
      ITEM_VARIATION: { item_id: `ITREC${String(k % 100).padStart(6, '0')}`, name: ['Small', 'Large'][k % 2], sku: `SKU-${k}`, pricing_type: 'FIXED_PRICING', price_money: money(300 + (k % 4) * 50), track_inventory: true },
      CATEGORY: { name: `Category ${k}` },
      MODIFIER_LIST: { name: `Milk ${k}`, selection_type: 'SINGLE' },
      MODIFIER: { name: `Option ${k}`, price_money: money(50), modifier_list_id: `MLREC${String(k % 10).padStart(4, '0')}` },
      TAX: { name: `Tax ${k}`, calculation_phase: 'TAX_SUBTOTAL_PHASE', inclusion_type: 'ADDITIVE', percentage: '8.0', enabled: true },
      DISCOUNT: { name: `Discount ${k}`, discount_type: 'FIXED_PERCENTAGE', percentage: '10.0' },
      IMAGE: { name: `image-${k}.png`, url: `https://items-images-production.s3.amazonaws.com/files/rec${k}.png` },
    }[type];
    const prefix = { ITEM: 'ITREC', ITEM_VARIATION: 'IVREC', CATEGORY: 'CATREC', MODIFIER_LIST: 'MLREC', MODIFIER: 'MOREC', TAX: 'TXREC', DISCOUNT: 'DSREC', IMAGE: 'IMREC' }[type];
    return { type, id: `${prefix}${String(k).padStart(type === 'CATEGORY' || type === 'MODIFIER_LIST' ? 4 : 6, '0')}`, created_at: iso(T0), updated_at: iso(at), version: at, is_deleted: false, present_at_all_locations: k % 4 !== 0, ...(k % 4 === 0 ? { present_at_location_ids: [LOCATIONS[0]] } : {}), [`${type.toLowerCase()}_data`]: data, ...extra };
  };

  const invoice = (k, location, at) => ({
    id: `inv:0-REC${String(location)}${String(k).padStart(6, '0')}`,
    version: 1 + (k % 3),
    location_id: LOCATIONS[location],
    order_id: `OINV${String(location)}${String(k).padStart(6, '0')}`,
    payment_requests: [{ uid: `pr-${k}`, request_type: 'BALANCE', due_date: iso(at + 14 * DAY).slice(0, 10), tipping_enabled: false, computed_amount_money: money(10000 + k * 10), total_completed_amount_money: money(k % 3 === 0 ? 10000 + k * 10 : 0), reminders: [] }],
    primary_recipient: { customer_id: `CREC${String(k % 240).padStart(8, '0')}`, given_name: 'Guest', family_name: String(k % 240), email_address: `guest${k % 240}@example.com` },
    invoice_number: String(5000 + location * 1000 + k),
    title: 'Catering',
    description: `Event ${k}`,
    scheduled_at: k % 10 === 0 ? iso(at + DAY) : undefined,
    public_url: `https://squareup.com/pay-invoice/inv:0-REC${String(location)}${String(k).padStart(6, '0')}`,
    next_payment_amount_money: money(k % 3 === 0 ? 0 : 10000 + k * 10),
    status: ['PAID', 'UNPAID', 'DRAFT', 'PARTIALLY_PAID', 'CANCELED'][k % 5],
    timezone: 'Europe/Skopje',
    created_at: iso(at),
    updated_at: iso(at + HOUR),
    accepted_payment_methods: { card: true, square_gift_card: false, bank_account: k % 2 === 0, buy_now_pay_later: false, cash_app_pay: false },
    custom_fields: [],
    delivery_method: k % 2 ? 'EMAIL' : 'SHARE_MANUALLY',
    sale_or_service_date: iso(at).slice(0, 10),
    store_payment_method_enabled: false,
  });

  const build = () => {
    locations = LOCATIONS.map((id, k) => ({ id, name: ['Main cafe', 'Second shop', 'Old kiosk'][k], business_name: 'Rosetta Cafe', type: 'PHYSICAL', status: k === 2 ? 'INACTIVE' : 'ACTIVE', merchant_id: 'MREC00000001', country: 'US', currency: 'USD', language_code: 'en-US', timezone: 'America/New_York', mcc: '5814', website_url: k ? undefined : 'https://cafe.example.com', address: { address_line_1: `${k + 1} Main St`, locality: 'New York', administrative_district_level_1: 'NY', postal_code: '10001', country: 'US' }, capabilities: k === 2 ? [] : ['CREDIT_CARD_PROCESSING', 'AUTOMATIC_TRANSFERS'], created_at: iso(T0 - 400 * DAY + k * DAY) }));
    payments = [
      ...Array.from({ length: 260 }, (_, k) => payment(k, 0, T0 + k * 2 * HOUR)),
      ...Array.from({ length: 80 }, (_, k) => payment(k, 1, T0 + k * 2 * HOUR + HOUR)),
      ...Array.from({ length: 5 }, (_, k) => payment(k, 2, T0 + k * DAY + 30 * MIN)),
    ];
    refunds = Array.from({ length: 30 }, (_, k) => ({ id: `RREC${String(k).padStart(8, '0')}_R`, status: k % 6 ? 'COMPLETED' : 'PENDING', amount_money: money(250 + k * 10), payment_id: payments[k * 3].id, order_id: payments[k * 3].order_id, location_id: payments[k * 3].location_id, created_at: iso(T0 + k * DAY + 3 * HOUR), updated_at: iso(T0 + k * DAY + 4 * HOUR), processing_fee: [{ effective_at: iso(T0 + k * DAY + 3 * HOUR), type: 'INITIAL', amount_money: money(-8) }], reason: 'Returned goods', destination_type: 'CARD', team_member_id: `TMREC${String(k % 14).padStart(6, '0')}` }));
    orders = [
      ...Array.from({ length: 1150 }, (_, k) => order(k, 0, T0 + k * 30 * MIN)),
      ...Array.from({ length: 120 }, (_, k) => order(k, 1, T0 + k * 3 * HOUR + 7 * MIN)),
    ];
    customers = Array.from({ length: 240 }, (_, k) => customer(k, T0 + k * 6 * HOUR));
    const types = [['ITEM', 100], ['ITEM_VARIATION', 180], ['CATEGORY', 10], ['MODIFIER_LIST', 10], ['MODIFIER', 30], ['TAX', 3], ['DISCOUNT', 7], ['IMAGE', 20]];
    catalog = [];
    let n = 0;
    for (const [type, count] of types) for (let k = 0; k < count; k += 1) catalog.push(catalogObject(k, type, T0 + (n += 1) * HOUR));
    for (let k = 0; k < 5; k += 1) catalog.push(catalogObject(900 + k, 'ITEM', T0 + (n += 1) * HOUR, { is_deleted: true }));
    teamMembers = Array.from({ length: 14 }, (_, k) => ({ id: `TMREC${String(k).padStart(6, '0')}`, reference_id: k % 3 ? undefined : `emp-${k}`, is_owner: k === 0, status: k % 7 === 6 ? 'INACTIVE' : 'ACTIVE', given_name: 'Staff', family_name: String(k), email_address: `staff${k}@example.com`, phone_number: `+1212555${String(1000 + k)}`, created_at: iso(T0 - 100 * DAY + k * DAY), updated_at: iso(T0 + k * DAY), assigned_locations: { assignment_type: k % 2 ? 'EXPLICIT_LOCATIONS' : 'ALL_CURRENT_AND_FUTURE_LOCATIONS', ...(k % 2 ? { location_ids: [LOCATIONS[1]] } : {}) }, wage_setting: { team_member_id: `TMREC${String(k).padStart(6, '0')}`, job_assignments: [{ job_title: 'Barista', pay_type: 'HOURLY', hourly_rate: money(1800) }], is_overtime_exempt: false, version: 1 } }));
    invoices = [
      ...Array.from({ length: 210 }, (_, k) => invoice(k, 0, T0 + k * DAY)),
      ...Array.from({ length: 15 }, (_, k) => invoice(k, 1, T0 + k * 2 * DAY)),
    ];
    counts = [];
    for (let k = 0; k < 180; k += 1) {
      counts.push({ catalog_object_id: `IVREC${String(k).padStart(6, '0')}`, catalog_object_type: 'ITEM_VARIATION', state: 'IN_STOCK', location_id: LOCATIONS[0], quantity: String(20 + (k % 30)), calculated_at: iso(T0 + k * 10 * MIN) });
      if (k % 3 === 0) counts.push({ catalog_object_id: `IVREC${String(k).padStart(6, '0')}`, catalog_object_type: 'ITEM_VARIATION', state: 'IN_STOCK', location_id: LOCATIONS[1], quantity: String(5 + (k % 7)) + '.5', calculated_at: iso(T0 + k * 10 * MIN + 3 * MIN), is_estimated: k % 9 === 0 });
    }
  };
  build();

  const at = (v) => Date.parse(v);
  const byTime = (field, order = 'ASC') => (a, b) => (order === 'DESC' ? -1 : 1) * (at(a[field]) - at(b[field]) || (a.id < b.id ? -1 : 1));
  const limitOf = (value, max, def, strict) => {
    if (value === undefined || value === null || value === '') return { n: def };
    const n = Number(value);
    if (strict && n < 1) return { error: bad('VALUE_TOO_LOW', `limit must be at least 1.`, 'limit') };
    if (strict && n > max) return { error: bad('VALUE_TOO_HIGH', `limit must be at most ${max}.`, 'limit') };
    return { n: n >= 1 && n <= max ? n : max };
  };
  const listAnswer = (key, rows, size, cursor, query) => {
    const page = pageOf(rows, size, cursor, query);
    if (page.error) return page.error;
    return { json: { [key]: page.out, ...(page.next ? { cursor: page.next } : {}) } };
  };

  const getPayments = (req) => {
    const q = req.query;
    const location = q.get('location_id') || LOCATIONS[0];
    const begin = q.get('begin_time') ? at(q.get('begin_time')) : Date.now() - 365 * DAY;
    const updatedBegin = q.get('updated_at_begin_time') ? at(q.get('updated_at_begin_time')) : -Infinity;
    const field = q.get('sort_field') || 'CREATED_AT';
    if (!['CREATED_AT', 'OFFLINE_CREATED_AT', 'UPDATED_AT'].includes(field)) return bad('INVALID_ENUM_VALUE', `Expected sort_field to be one of CREATED_AT, OFFLINE_CREATED_AT, UPDATED_AT.`, 'sort_field');
    const rows = payments.filter((p) => p.location_id === location && at(p.created_at) >= begin && at(p.updated_at) >= updatedBegin).sort(byTime(field === 'UPDATED_AT' ? 'updated_at' : 'created_at', q.get('sort_order') || 'DESC'));
    const query = Object.fromEntries([...q.entries()].filter(([k]) => k !== 'cursor'));
    return listAnswer('payments', rows, limitOf(q.get('limit'), 100, 100).n, q.get('cursor'), query);
  };

  const getRefunds = (req) => {
    const q = req.query;
    const begin = q.get('begin_time') ? at(q.get('begin_time')) : Date.now() - 365 * DAY;
    const updatedBegin = q.get('updated_at_begin_time') ? at(q.get('updated_at_begin_time')) : begin;
    const rows = refunds.filter((r) => (!q.get('location_id') || r.location_id === q.get('location_id')) && at(r.created_at) >= begin && at(r.updated_at) >= updatedBegin).sort(byTime('created_at', q.get('sort_order') || 'DESC'));
    const query = Object.fromEntries([...q.entries()].filter(([k]) => k !== 'cursor'));
    return listAnswer('refunds', rows, limitOf(q.get('limit'), 100, 100).n, q.get('cursor'), query);
  };

  const searchOrders = (req) => {
    const { cursor, ...body } = req.body || {};
    const ids = body.location_ids || [];
    if (!ids.length) return bad('MISSING_REQUIRED_PARAMETER', 'Missing required parameter.', 'location_ids');
    if (ids.length > 10) return bad('TOO_MANY_LOCATIONS', 'At most 10 location IDs can be searched at once.', 'location_ids');
    const filter = (((body.query || {}).filter || {}).date_time_filter) || {};
    const sort = (body.query || {}).sort || { sort_field: 'CREATED_AT', sort_order: 'DESC' };
    const filterField = Object.keys(filter)[0];
    if (filterField && filterField.toUpperCase() !== sort.sort_field) return bad('INVALID_VALUE', `Sort field ${sort.sort_field} must match the date_time_filter field ${filterField}.`, 'query.sort.sort_field');
    const limit = limitOf(body.limit, 1000, 500);
    const field = (sort.sort_field || 'CREATED_AT').toLowerCase();
    const range = filterField ? filter[filterField] : {};
    const rows = orders.filter((o) => ids.includes(o.location_id) && (!range.start_at || at(o[filterField]) >= at(range.start_at)) && (!range.end_at || at(o[filterField]) <= at(range.end_at))).sort(byTime(field, sort.sort_order || 'DESC'));
    return listAnswer('orders', rows, limit.n, cursor, body);
  };

  const searchCustomers = (req) => {
    const { cursor, ...body } = req.body || {};
    const limit = limitOf(body.limit, 100, 100, true);
    if (limit.error) return limit.error;
    const range = ((body.query || {}).filter || {}).updated_at || {};
    const sort = (body.query || {}).sort;
    let rows = customers.filter((c) => (!range.start_at || at(c.updated_at) >= at(range.start_at)) && (!range.end_at || at(c.updated_at) <= at(range.end_at)));
    rows = sort ? rows.sort(byTime('created_at', sort.order || 'ASC')) : rows.sort((a, b) => `${a.given_name} ${a.family_name}`.localeCompare(`${b.given_name} ${b.family_name}`));
    const answer = listAnswer('customers', rows, limit.n, cursor, body);
    if (answer.json && !answer.json.customers.length) return { json: {} };
    return answer;
  };

  const searchCatalog = (req) => {
    const { cursor, ...body } = req.body || {};
    const types = body.object_types || ['ITEM', 'CATEGORY', 'TAX', 'DISCOUNT', 'MODIFIER_LIST'];
    const since = body.begin_time ? at(body.begin_time) : -Infinity;
    const rows = catalog.filter((o) => types.includes(o.type) && (body.include_deleted_objects || !o.is_deleted) && at(o.updated_at) > since);
    const page = pageOf(rows, Math.min(limitOf(body.limit, 1000, 100).n, 100), cursor, body);
    if (page.error) return page.error;
    return { json: { objects: page.out, ...(page.next ? { cursor: page.next } : {}), latest_time: catalog.reduce((m, o) => (o.updated_at > m ? o.updated_at : m), '') } };
  };

  const listInvoices = (req) => {
    const q = req.query;
    if (!q.get('location_id')) return bad('MISSING_REQUIRED_PARAMETER', 'Missing required parameter.', 'location_id');
    const limit = limitOf(q.get('limit'), 200, 100, true);
    if (limit.error) return limit.error;
    const rows = invoices.filter((i) => i.location_id === q.get('location_id'));
    return listAnswer('invoices', rows, limit.n, q.get('cursor'), { location_id: q.get('location_id'), limit: limit.n });
  };

  const batchCounts = (req) => {
    const { cursor, ...body } = req.body || {};
    const limit = limitOf(body.limit, 1000, 1000, true);
    if (limit.error) return limit.error;
    const after = body.updated_after ? at(body.updated_after) : 0;
    const rows = counts.filter((c) => at(c.calculated_at) > after && (!body.location_ids || body.location_ids.includes(c.location_id)));
    return listAnswer('counts', rows, limit.n, cursor, body);
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'AUTHENTICATION_ERROR', 'UNAUTHORIZED', 'This request could not be authorized.');
    calls += 1;
    if (calls === 6) return fail(429, 'RATE_LIMIT_ERROR', 'RATE_LIMITED', 'Rate limit exceeded. Try again later.');
    const route = `${req.method} ${req.path}`;
    switch (route) {
      case 'GET /v2/locations':
        return { json: { locations } };
      case 'GET /v2/payments':
        return getPayments(req);
      case 'GET /v2/refunds':
        return getRefunds(req);
      case 'POST /v2/orders/search':
        return searchOrders(req);
      case 'POST /v2/customers/search':
        return searchCustomers(req);
      case 'POST /v2/catalog/search':
        return searchCatalog(req);
      case 'POST /v2/team-members/search': {
        const { cursor, ...body } = req.body || {};
        const limit = limitOf(body.limit, 200, 100, true);
        if (limit.error) return limit.error;
        return listAnswer('team_members', teamMembers, limit.n, cursor, body);
      }
      case 'GET /v2/invoices':
        return listInvoices(req);
      case 'POST /v2/inventory/counts/batch-retrieve':
        return batchCounts(req);
      default:
        return fail(404, 'INVALID_REQUEST_ERROR', 'NOT_FOUND', `Resource not found: ${route}`);
    }
  };

  return {
    token: TOKEN,
    version: VERSION,
    handler,
    reset: build,
    // Payments: 3 new at the main location, 2 new and 1 changed at the
    // second; refunds: 1 new; orders: 4 new at the main location, 1 changed at
    // the second; customers: 2 new, 1 changed; catalog: 2 items changed, 1
    // deleted; team members: 1 new; invoices: 1 new; inventory: 3 counts.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) payments.push(payment(500 + k, 0, now - (40 - k * 10) * MIN));
      for (let k = 0; k < 2; k += 1) payments.push(payment(500 + k, 1, now - (35 - k * 10) * MIN));
      const p = payments.find((x) => x.id === 'PREC0100000010');
      Object.assign(p, { updated_at: iso(now - 5 * MIN), refunded_money: money(500), refund_ids: ['RRECNEW00001_R'] });
      refunds.push({ ...refunds[0], id: 'RRECNEW00001_R', payment_id: p.id, location_id: p.location_id, amount_money: money(500), created_at: iso(now - 6 * MIN), updated_at: iso(now - 5 * MIN) });
      for (let k = 0; k < 4; k += 1) orders.push(order(2000 + k, 0, now - (30 - k * 5) * MIN));
      Object.assign(orders.find((o) => o.id === 'OREC0100000003'), { state: 'COMPLETED', updated_at: iso(now - 3 * MIN), closed_at: iso(now - 3 * MIN), version: 4 });
      customers.push(customer(240, now - 2 * HOUR), customer(241, now - HOUR));
      Object.assign(customers[7], { email_address: 'guest7@new.example.com', updated_at: iso(now - 20 * MIN), version: 2 });
      for (const id of ['ITREC000003', 'ITREC000004']) Object.assign(catalog.find((o) => o.id === id), { updated_at: iso(now - 10 * MIN), version: now - 10 * MIN });
      Object.assign(catalog.find((o) => o.id === 'ITREC000005'), { is_deleted: true, updated_at: iso(now - 8 * MIN), version: now - 8 * MIN });
      teamMembers.push({ ...teamMembers[1], id: 'TMREC000014', family_name: '14', email_address: 'staff14@example.com', created_at: iso(now - DAY), updated_at: iso(now - DAY) });
      invoices.push(invoice(15, 1, now - DAY));
      for (const k of [10, 20, 30]) Object.assign(counts.find((c) => c.catalog_object_id === `IVREC${String(k).padStart(6, '0')}` && c.location_id === LOCATIONS[0]), { quantity: '3', calculated_at: iso(now - (k / 10) * MIN) });
    },
  };
};

module.exports = { createSquareApi };
