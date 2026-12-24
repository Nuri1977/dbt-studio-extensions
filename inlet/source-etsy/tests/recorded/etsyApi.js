'use strict';
// Recorded Etsy Open API v3 for the tests, written by hand in the shape of
// Etsy's own API reference and guides (developers.etsy.com); sample data
// made up for the tests, NOT captured from a real shop.
//
// The token endpoint (POST /v3/public/oauth/token with
// grant_type=refresh_token, client_id (the keystring) and refresh_token, as a
// form; it answers access_token (the user's numeric ID, a period and the
// token), token_type Bearer, expires_in 3600 and refresh_token, here the same
// refresh token again, as in Etsy's example) and the API at
// /v3/application: every request needs "x-api-key: <keystring>:<shared
// secret>" (403 without it) and "Authorization: Bearer <access token>" (401
// when it is wrong or ran out). Lists answer { count, results }, paged with
// limit (1 to 100, 25 by default; 400 above 100) and offset. GET /users/me
// answers { user_id, shop_id }; /shops/{shop_id} the shop; /sections,
// /shipping-profiles, /policies/return and /production-partners their lists
// whole; /listings takes state (active by default; inactive, sold_out,
// draft, expired), sort_on (created, price, updated, score) and sort_order;
// /receipts takes min_last_modified (seconds), sort_on (created, updated,
// receipt_id) and sort_order, and each receipt carries its transactions;
// /reviews takes min_created (seconds), newest first;
// /payment-account/ledger-entries needs min_created and max_created
// (seconds, both included), oldest first. Times are seconds since 1970;
// money is { amount, divisor, currency_code }; errors are { "error": "..." }.
// One 429 with retry-after on the way.

const ORIGIN = 'https://api.etsy.com';
const KEYSTRING = 'recordedetsykeystring1234';
const SECRET = 'recordedetsysecret';
const REFRESH = '81234567.recorded-etsy-refresh';
const USER_ID = 81234567;
const SHOP_ID = 34567890;
const HOUR = 3600;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;

const fail = (status, error, headers) => ({ status, headers, json: { error } });
const money = (cents) => ({ amount: cents, divisor: 100, currency_code: 'EUR' });

// Listings by state: the first 245 (by age) are not active.
const STATE_OF = (k) => (k < 40 ? 'inactive' : k < 130 ? 'sold_out' : k < 155 ? 'draft' : k < 245 ? 'expired' : 'active');
const LISTINGS = 905;
const RECEIPTS = 1350; // 150 last changed before 2025
const OLD_RECEIPTS = 150;
const REVIEWS = 520; // 80 written before 2025
const OLD_REVIEWS = 80;
const LEDGER = 2800; // one every 6 hours from 30 days before 2025

const createEtsyApi = () => {
  let data;
  let calls = 0;
  let accessN = 0;
  const access = new Set();

  const listing = (k, state, updated) => ({
    listing_id: 1500000000 + k,
    user_id: USER_ID,
    shop_id: SHOP_ID,
    title: `Handmade item ${k}`,
    description: `A lovely handmade item, number ${k}.`,
    state,
    creation_timestamp: updated - 30 * DAY,
    created_timestamp: updated - 30 * DAY,
    ending_timestamp: updated + 120 * DAY,
    original_creation_timestamp: updated - 30 * DAY,
    last_modified_timestamp: updated,
    updated_timestamp: updated,
    state_timestamp: updated,
    quantity: state === 'sold_out' ? 0 : (k % 7) + 1,
    shop_section_id: 40000000 + (k % 12),
    featured_rank: k % 50 === 0 ? 1 : -1,
    url: `https://www.etsy.com/listing/${1500000000 + k}/handmade-item-${k}`,
    num_favorers: k % 37,
    non_taxable: false,
    is_taxable: true,
    is_customizable: k % 4 === 0,
    is_personalizable: k % 5 === 0,
    personalization_is_required: false,
    personalization_char_count_max: null,
    personalization_instructions: null,
    listing_type: k % 10 === 0 ? 'download' : 'physical',
    tags: ['handmade', `tag${k % 9}`],
    materials: k % 2 ? ['wood'] : ['cotton', 'linen'],
    shipping_profile_id: k % 10 === 0 ? null : 190000000 + (k % 6),
    return_policy_id: 50000000 + (k % 3),
    processing_min: 1,
    processing_max: 3,
    who_made: 'i_did',
    when_made: 'made_to_order',
    is_supply: false,
    item_weight: 250 + k,
    item_weight_unit: 'g',
    item_length: 20,
    item_width: 10,
    item_height: 5,
    item_dimensions_unit: 'cm',
    is_private: false,
    style: [],
    file_data: '',
    has_variations: k % 3 === 0,
    should_auto_renew: true,
    language: 'en-US',
    price: money(1500 + (k % 40) * 125),
    taxonomy_id: 1000 + (k % 20),
    views: k * 3,
  });

  const transaction = (receiptId, k, j, created, buyer, shipped) => ({
    transaction_id: 3900000000 + k * 10 + j,
    title: `Handmade item ${(k + j) % LISTINGS}`,
    description: `A lovely handmade item, number ${(k + j) % LISTINGS}.`,
    seller_user_id: USER_ID,
    buyer_user_id: buyer,
    create_timestamp: created,
    created_timestamp: created,
    paid_timestamp: created + 600,
    shipped_timestamp: shipped,
    quantity: 1 + (j % 2),
    listing_image_id: 5000000000 + k,
    receipt_id: receiptId,
    is_digital: (k + j) % 10 === 0,
    file_data: '',
    listing_id: 1500000000 + ((k + j) % LISTINGS),
    transaction_type: 'listing',
    product_id: 9000000000 + k * 10 + j,
    sku: `SKU-${k}-${j}`,
    price: money(1500 + ((k + j) % 40) * 125),
    shipping_cost: money(j === 0 ? 450 : 0),
    variations: j % 2 ? [{ property_id: 200, value_id: 1213, formatted_name: 'Colour', formatted_value: 'Blue' }] : [],
    product_data: [],
    shipping_profile_id: 190000000 + (k % 6),
    min_processing_days: 1,
    max_processing_days: 3,
    shipping_method: null,
    shipping_upgrade: null,
    expected_ship_date: created + 3 * DAY,
    buyer_coupon: 0,
    shop_coupon: 0,
  });

  const receipt = (k, updated, shipped = true) => {
    const id = 2700000000 + k;
    const created = updated - 2 * DAY;
    const buyer = 600000000 + (k % 300);
    const transactions = Array.from({ length: 1 + (k % 3) }, (_, j) => transaction(id, k, j, created, buyer, shipped ? updated : null));
    const items = transactions.reduce((sum, t) => sum + t.price.amount * t.quantity, 0);
    return {
      receipt_id: id,
      receipt_type: 0,
      seller_user_id: USER_ID,
      seller_email: 'shop@example.com',
      buyer_user_id: buyer,
      buyer_email: `buyer${k % 300}@example.com`,
      name: `Buyer ${k % 300}`,
      first_line: `${k} Example Street`,
      second_line: null,
      city: k % 2 ? 'Berlin' : 'Skopje',
      state: null,
      zip: k % 2 ? '10115' : '1000',
      status: shipped ? 'Completed' : 'Paid',
      formatted_address: `Buyer ${k % 300}\n${k} Example Street\n${k % 2 ? '10115 Berlin\nGermany' : '1000 Skopje\nNorth Macedonia'}`,
      country_iso: k % 2 ? 'DE' : 'MK',
      payment_method: k % 4 ? 'cc' : 'paypal',
      payment_email: '',
      message_from_seller: null,
      message_from_buyer: k % 6 === 0 ? 'Gift wrap please' : '',
      message_from_payment: null,
      is_paid: true,
      is_shipped: shipped,
      create_timestamp: created,
      created_timestamp: created,
      update_timestamp: updated,
      updated_timestamp: updated,
      is_gift: k % 6 === 0,
      gift_message: k % 6 === 0 ? 'Happy birthday!' : '',
      gift_sender: '',
      grandtotal: money(items + 450 + 190),
      subtotal: money(items),
      total_price: money(items),
      total_shipping_cost: money(450),
      total_tax_cost: money(190),
      total_vat_cost: money(0),
      discount_amt: money(0),
      gift_wrap_price: money(0),
      shipments: shipped ? [{ receipt_shipping_id: 8000000000 + k, shipment_notification_timestamp: updated, carrier_name: 'DHL', tracking_code: `JD0146000${k}` }] : [],
      transactions,
      refunds: k % 50 === 0 ? [{ amount: money(500), created_timestamp: updated, reason: 'Damaged', note_from_issuer: '', status: 'complete' }] : [],
    };
  };

  const review = (k, created) => ({
    shop_id: SHOP_ID,
    listing_id: 1500000000 + (k % LISTINGS),
    transaction_id: 3900000000 + k * 10 + 9,
    buyer_user_id: 600000000 + (k % 300),
    rating: 3 + (k % 3),
    review: k % 4 ? `Great item, review ${k}` : '',
    language: 'en',
    image_url_fullxfull: k % 9 === 0 ? `https://i.etsystatic.com/review${k}.jpg` : null,
    create_timestamp: created,
    created_timestamp: created,
    update_timestamp: created,
    updated_timestamp: created,
  });

  const ledgerEntry = (k, created) => ({
    entry_id: 70000000 + k,
    ledger_id: 9100000,
    sequence_number: k + 1,
    amount: k % 5 === 4 ? -(20 + (k % 30)) : 1200 + (k % 40) * 10,
    currency: 'EUR',
    description: k % 5 === 4 ? 'transaction' : 'sale',
    balance: 50000 + k * 37,
    create_date: created,
    created_timestamp: created,
    ledger_type: k % 5 === 4 ? 'transaction' : 'sale',
    reference_type: k % 5 === 4 ? 'transaction' : 'receipt',
    reference_id: String(2700000000 + (k % RECEIPTS)),
    payment_adjustments: [],
  });

  const build = () => {
    const listings = Array.from({ length: LISTINGS }, (_, k) => listing(k, STATE_OF(k), T0 - 200 * DAY + k * 13 * HOUR));
    const receipts = Array.from({ length: RECEIPTS }, (_, k) => receipt(k, k < OLD_RECEIPTS ? T0 - (OLD_RECEIPTS - k) * DAY : T0 + (k - OLD_RECEIPTS) * 11 * HOUR));
    const reviews = Array.from({ length: REVIEWS }, (_, k) => review(k, k < OLD_REVIEWS ? T0 - (OLD_REVIEWS - k) * DAY : T0 + (k - OLD_REVIEWS) * 30 * HOUR));
    const ledger = Array.from({ length: LEDGER }, (_, k) => ledgerEntry(k, T0 - 30 * DAY + k * 6 * HOUR));
    const sections = Array.from({ length: 12 }, (_, k) => ({ shop_section_id: 40000000 + k, title: `Section ${k}`, rank: k + 1, user_id: USER_ID, active_listing_count: listings.filter((l) => l.state === 'active' && l.shop_section_id === 40000000 + k).length }));
    const shippingProfiles = Array.from({ length: 6 }, (_, k) => ({
      shipping_profile_id: 190000000 + k,
      title: `Profile ${k}`,
      user_id: USER_ID,
      min_processing_days: 1,
      max_processing_days: 3 + k,
      processing_days_display_label: `1-${3 + k} business days`,
      origin_country_iso: 'MK',
      is_deleted: k === 5,
      shipping_profile_destinations: [
        { shipping_profile_destination_id: 300000 + k * 2, shipping_profile_id: 190000000 + k, origin_country_iso: 'MK', destination_country_iso: 'DE', destination_region: 'none', primary_cost: money(450), secondary_cost: money(100), shipping_carrier_id: 0, mail_class: null, min_delivery_days: 3, max_delivery_days: 7 },
        { shipping_profile_destination_id: 300001 + k * 2, shipping_profile_id: 190000000 + k, origin_country_iso: 'MK', destination_country_iso: '', destination_region: 'eu', primary_cost: money(650), secondary_cost: money(150), shipping_carrier_id: 0, mail_class: null, min_delivery_days: 5, max_delivery_days: 10 },
      ],
      shipping_profile_upgrades: k % 2 ? [{ shipping_profile_id: 190000000 + k, upgrade_id: 700 + k, upgrade_name: 'Express', type: '0', rank: 1, language: 'en-US', price: money(900), secondary_price: money(900), shipping_carrier_id: 0, mail_class: null, min_delivery_days: 1, max_delivery_days: 2 }] : [],
      origin_postal_code: '1000',
      profile_type: k === 0 ? 'calculated' : 'manual',
      domestic_handling_fee: 0,
      international_handling_fee: k === 0 ? 1.5 : 0,
    }));
    const returnPolicies = Array.from({ length: 3 }, (_, k) => ({ return_policy_id: 50000000 + k, shop_id: SHOP_ID, accepts_returns: k !== 2, accepts_exchanges: k !== 1, return_deadline: k === 2 ? null : [14, 30][k] }));
    const partners = [
      { production_partner_id: 1100001, partner_name: 'Skopje Print Studio', location: 'Skopje, North Macedonia' },
      { production_partner_id: 1100002, partner_name: 'Woodworks Ohrid', location: 'Ohrid, North Macedonia' },
    ];
    data = { listings, receipts, reviews, ledger, sections, shippingProfiles, returnPolicies, partners, next: { listing: LISTINGS, receipt: RECEIPTS, review: REVIEWS, ledger: LEDGER } };
  };
  build();

  const shop = () => ({
    shop_id: SHOP_ID,
    user_id: USER_ID,
    shop_name: 'RecordedCraftShop',
    create_date: T0 - 900 * DAY,
    created_timestamp: T0 - 900 * DAY,
    title: 'Handmade things from Skopje',
    announcement: 'Welcome! Orders ship in 1-3 days.',
    currency_code: 'EUR',
    is_vacation: false,
    vacation_message: null,
    sale_message: 'Thank you for your order!',
    digital_sale_message: null,
    update_date: T0 + 600 * DAY,
    updated_timestamp: T0 + 600 * DAY,
    listing_active_count: data.listings.filter((l) => l.state === 'active').length,
    digital_listing_count: data.listings.filter((l) => l.listing_type === 'download').length,
    login_name: 'recordedcrafter',
    accepts_custom_requests: true,
    vacation_autoreply: null,
    url: 'https://www.etsy.com/shop/RecordedCraftShop',
    image_url_760x100: null,
    num_favorers: 812,
    languages: ['en-US', 'de'],
    icon_url_fullxfull: null,
    is_using_structured_policies: true,
    has_onboarded_structured_policies: true,
    include_dispute_form_link: false,
    is_direct_checkout_onboarded: true,
    is_etsy_payments_onboarded: true,
    is_calculated_eligible: true,
    is_opted_in_to_buyer_promise: true,
    is_shop_us_based: false,
    transaction_sold_count: 2400,
    shipping_from_country_iso: 'MK',
    shop_location_country_iso: 'MK',
    review_count: data.reviews.length,
    review_average: 4.1,
  });

  // A page of a list: { count, results } with limit and offset.
  const page = (req, rows) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 25;
    const offset = req.query.has('offset') ? Number(req.query.get('offset')) : 0;
    if (!(limit >= 1 && limit <= 100)) return fail(400, 'Expected int value between 1 and 100 for parameter limit');
    if (!(offset >= 0)) return fail(400, 'Expected a non-negative int value for parameter offset');
    return { json: { count: rows.length, results: rows.slice(offset, offset + limit) } };
  };
  const seconds = (req, name) => (req.query.has(name) ? Number(req.query.get(name)) : null);
  const byField = (field, order) => (a, b) => (order === 'asc' || order === 'ascending' || order === 'up' ? 1 : -1) * (a[field] - b[field] || Object.values(a)[0] - Object.values(b)[0]);

  const token = (req) => {
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'grant_type must be refresh_token or authorization_code' } };
    if (b.client_id !== KEYSTRING) return { status: 400, json: { error: 'invalid_client', error_description: 'Unknown client_id' } };
    if (b.refresh_token !== REFRESH) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid refresh token' } };
    accessN += 1;
    const t = `${USER_ID}.recorded-etsy-access-${accessN}`;
    access.add(t);
    return { json: { access_token: t, token_type: 'Bearer', expires_in: 3600, refresh_token: REFRESH, scope: 'shops_r listings_r transactions_r' } };
  };

  const handler = (req) => {
    if (req.path === '/v3/public/oauth/token') return req.method === 'POST' ? token(req) : fail(405, 'Method not allowed');
    if (!req.path.startsWith('/v3/application/')) return fail(404, 'Not found');
    if (req.headers['x-api-key'] !== `${KEYSTRING}:${SECRET}`) return fail(403, 'Invalid API key: the x-api-key header must be your keystring and shared secret, separated by a colon');
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!access.has(bearer)) return fail(401, 'invalid_token');
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    const p = req.path.slice('/v3/application'.length);
    if (p === '/users/me') return { json: { user_id: USER_ID, shop_id: SHOP_ID } };
    const m = /^\/shops\/(\d+)(\/.*)?$/.exec(p);
    if (!m) return fail(404, 'Not found');
    if (Number(m[1]) !== SHOP_ID) return fail(403, `This user may not read shop ${m[1]}`);
    const rest = m[2] || '';
    if (rest === '') return { json: shop() };
    if (rest === '/sections') return { json: { count: data.sections.length, results: data.sections } };
    if (rest === '/shipping-profiles') return { json: { count: data.shippingProfiles.length, results: data.shippingProfiles } };
    if (rest === '/policies/return') return { json: { count: data.returnPolicies.length, results: data.returnPolicies } };
    if (rest === '/production-partners') return { json: { count: data.partners.length, results: data.partners } };
    if (rest === '/listings') {
      const state = req.query.get('state') || 'active';
      if (!['active', 'inactive', 'sold_out', 'draft', 'removed', 'expired'].includes(state)) return fail(400, 'Expected state to be one of active, inactive, sold_out, draft, removed, expired');
      const sortOn = req.query.get('sort_on') || 'created';
      const field = { created: 'created_timestamp', updated: 'updated_timestamp', price: 'quantity', score: 'num_favorers' }[sortOn];
      if (!field) return fail(400, 'Expected sort_on to be one of created, price, updated, score');
      return page(req, data.listings.filter((l) => l.state === state).sort(byField(field, req.query.get('sort_order') || 'desc')));
    }
    if (rest === '/receipts') {
      const since = seconds(req, 'min_last_modified');
      const sortOn = req.query.get('sort_on') || 'created';
      const field = { created: 'created_timestamp', updated: 'updated_timestamp', receipt_id: 'receipt_id' }[sortOn];
      if (!field) return fail(400, 'Expected sort_on to be one of created, updated, receipt_id');
      return page(req, data.receipts.filter((r) => since === null || r.updated_timestamp >= since).sort(byField(field, req.query.get('sort_order') || 'desc')));
    }
    if (rest === '/reviews') {
      const since = seconds(req, 'min_created');
      return page(req, data.reviews.filter((r) => since === null || r.created_timestamp >= since).sort(byField('created_timestamp', 'desc')));
    }
    if (rest === '/payment-account/ledger-entries') {
      const from = seconds(req, 'min_created');
      const to = seconds(req, 'max_created');
      if (from === null || to === null) return fail(400, 'min_created and max_created are required');
      if (!(to > from)) return fail(400, 'max_created must be greater than min_created');
      return page(req, data.ledger.filter((e) => e.created_timestamp >= from && e.created_timestamp <= to).sort(byField('created_timestamp', 'asc')));
    }
    return fail(404, 'Not found');
  };

  return {
    keystring: KEYSTRING,
    sharedSecret: SECRET,
    refreshToken: REFRESH,
    userId: USER_ID,
    shopId: SHOP_ID,
    handler,
    data: () => data,
    // New and changed data: 2 new active listings, one active listing sold
    // out and one draft published; 3 new receipts (not shipped yet) and 2
    // refunded ones; 4 new reviews; 6 new
    // ledger entries; a new shop section.
    advance: () => {
      const now = Math.floor(Date.now() / 1000);
      for (const at of [now - 3 * HOUR, now - 2 * HOUR]) {
        data.listings.push(listing(data.next.listing, 'active', at));
        data.next.listing += 1;
      }
      const l = (k) => data.listings.find((x) => x.listing_id === 1500000000 + k);
      Object.assign(l(500), { state: 'sold_out', quantity: 0, updated_timestamp: now - 40 * 60, state_timestamp: now - 40 * 60 });
      Object.assign(l(140), { state: 'active', updated_timestamp: now - 30 * 60, state_timestamp: now - 30 * 60 });
      for (const at of [now - 3 * HOUR, now - 2 * HOUR, now - HOUR]) {
        data.receipts.push(receipt(data.next.receipt, at, false));
        data.next.receipt += 1;
      }
      for (const k of [1300, 1301]) {
        const i = data.receipts.findIndex((r) => r.receipt_id === 2700000000 + k);
        data.receipts[i] = { ...receipt(k, now - 20 * 60), status: 'Fully Refunded', refunds: [{ amount: data.receipts[i].grandtotal, created_timestamp: now - 20 * 60, reason: 'Lost in the post', note_from_issuer: '', status: 'complete' }] };
      }
      for (let j = 0; j < 4; j += 1) {
        data.reviews.push(review(data.next.review, now - (4 - j) * HOUR));
        data.next.review += 1;
      }
      for (let j = 0; j < 6; j += 1) {
        data.ledger.push(ledgerEntry(data.next.ledger, now - (6 - j) * 10 * 60));
        data.next.ledger += 1;
      }
      data.sections.push({ shop_section_id: 40000012, title: 'Section 12', rank: 13, user_id: USER_ID, active_listing_count: 0 });
    },
  };
};

module.exports = { createEtsyApi, ORIGIN, T0, SHOP_ID, USER_ID };
