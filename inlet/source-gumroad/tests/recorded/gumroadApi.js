'use strict';
// Recorded Gumroad API v2 for the tests, written by hand in the shape of
// Gumroad's API reference (app.gumroad.com/api); NOT captured from a real
// account. Every name in it is made up; prices are in cents.
//
// access_token as a query parameter. Answers are { success, ... }. Products
// come in one list; sales take after (a day) and page_key, newest first, 10
// to a page here, with next_page_key while there are more; subscribers are
// read per product. Errors are { success: false, message }; one 429 on the way.

const ORIGIN = 'https://api.gumroad.com';
const TOKEN = 'gumroad_recorded_token';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createGumroadApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const products = [
    { id: 'prod_a', name: 'Sketch brushes', description: 'Brushes', custom_permalink: null, short_url: 'https://gum.co/a', url: null, price: 1500, currency: 'usd', formatted_price: '$15', published: true, deleted: false, is_tiered_membership: false, recurrences: null, customizable_price: false, max_purchase_count: null, sales_count: 60, sales_usd_cents: 90000, tags: ['art'], variants: [] },
    { id: 'prod_b', name: 'Drawing course', description: 'Course', custom_permalink: 'course', short_url: 'https://gum.co/b', url: null, price: 4900, currency: 'usd', formatted_price: '$49', published: true, deleted: false, is_tiered_membership: false, recurrences: null, customizable_price: true, max_purchase_count: 100, sales_count: 30, sales_usd_cents: 147000, tags: [], variants: [] },
    { id: 'prod_c', name: 'Art club', description: 'Membership', custom_permalink: 'club', short_url: 'https://gum.co/c', url: null, price: 500, currency: 'usd', formatted_price: '$5 a month', published: true, deleted: false, is_tiered_membership: true, recurrences: ['monthly', 'yearly'], customizable_price: false, max_purchase_count: null, sales_count: 20, sales_usd_cents: 10000, tags: [], variants: [{ title: 'Tier', options: [{ name: 'Fan' }] }] },
  ];
  const sale = (k, t) => ({ id: `sale_${k}`, order_id: 100000 + k, created_at: iso(t), product_id: products[k % 3].id, product_name: products[k % 3].name, product_permalink: products[k % 3].short_url, email: `fan${k}@mail.example`, full_name: `Fan ${k}`, price: products[k % 3].price, gumroad_fee: 150, currency_symbol: '$', formatted_display_price: products[k % 3].formatted_price, quantity: 1, variants: k % 3 === 2 ? { Tier: 'Fan' } : {}, paid: true, refunded: k % 17 === 5, partially_refunded: false, chargedback: false, disputed: false, subscription_id: k % 3 === 2 ? `subs_${k}` : null, recurring_charge: false, cancelled: false, ended: false, offer_code: null, affiliate: null, country: 'United States', ip_country: 'United States', referrer: 'direct', discover_fee_charged: false, can_contact: true });
  // 90 sales, one every 20 hours over the last 75 days.
  const sales = Array.from({ length: 90 }, (_, k) => sale(k, MIDNIGHT - (89 - k) * 20 * HOUR + HOUR));
  const subscribers = Array.from({ length: 12 }, (_, k) => ({ id: `subs_${k}`, product_id: 'prod_c', product_name: 'Art club', user_id: `user_${k}`, user_email: `fan${k}@mail.example`, purchase_ids: [`sale_${k}`], status: k % 4 ? 'alive' : 'cancelled', recurrence: 'monthly', charge_occurrence_count: null, created_at: iso(MIDNIGHT - 60 * DAY), user_requested_cancellation_at: null, cancelled_at: k % 4 ? null : iso(MIDNIGHT - 5 * DAY), ended_at: null, failed_at: null, free_trial_ends_at: null }));

  const handler = (req) => {
    if (req.query.get('access_token') !== TOKEN) return { status: 401, json: { success: false, message: 'The access token you provided is invalid.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { success: false, message: 'Too many requests' } };
    if (req.path === '/v2/user') return { json: { success: true, user: { name: 'Ink Artist', email: 'artist@mail.example' } } };
    if (req.path === '/v2/products') return { json: { success: true, products } };
    if (req.path === '/v2/sales') {
      const after = req.query.get('after');
      if (after && !/^\d{4}-\d{2}-\d{2}$/.test(after)) return { status: 400, json: { success: false, message: 'after must be YYYY-MM-DD' } };
      const kept = [...sales].reverse().filter((s) => !after || s.created_at >= `${after}T00:00:00.000Z`);
      const from = Number(req.query.get('page_key') || 0);
      const more = from + 10 < kept.length;
      return { json: { success: true, sales: kept.slice(from, from + 10), next_page_key: more ? String(from + 10) : undefined, next_page_url: more ? `/v2/sales?page_key=${from + 10}` : undefined } };
    }
    const sub = req.path.match(/^\/v2\/products\/([^/]+)\/subscribers$/);
    if (sub) return { json: { success: true, subscribers: subscribers.filter((s) => s.product_id === sub[1]) } };
    return { status: 404, json: { success: false, message: 'Not found' } };
  };

  return {
    token: TOKEN,
    handler,
    // A new sale.
    advance: () => { sales.push(sale(90, MIDNIGHT + 2 * HOUR)); },
  };
};

module.exports = { createGumroadApi, ORIGIN };
