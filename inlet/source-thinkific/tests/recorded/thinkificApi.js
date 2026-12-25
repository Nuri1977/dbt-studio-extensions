'use strict';
// Recorded Thinkific Admin API (api.thinkific.com/api/public/v1) for the
// tests, written by hand from Thinkific's API reference
// (developers.thinkific.com), in the shape it documents. NOT captured from a
// real school: every record here is sample data made up for the tests.
//
// Signed in with X-Auth-API-Key and X-Auth-Subdomain; a wrong key is a 401
// { error }. Lists answer { items, meta: { pagination: { current_page,
// next_page, prev_page, total_pages, total_items } } } and take page and limit.
// Enrollments take query[updated_after]. One 429.

const ORIGIN = 'https://api.thinkific.com';
const KEY = 'recordedthinkifickey000000001';
const SUBDOMAIN = 'acmeschool';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();

const createThinkificApi = () => {
  let data;
  let calls = 0;
  // Enrollment k changed 3 hours after k-1, from 3 days before the start date.
  const enrollment = (k, at = T0 - 3 * DAY + k * 3 * 3600000) => ({ id: 70000 + k, user_email: `student${k % 400}@example.com`, user_name: `Student ${k % 400}`, user_id: 1000 + (k % 400), course_name: `Course ${k % 6}`, course_id: 20 + (k % 6), percentage_completed: (k % 11) / 10, expired: false, is_free_trial: k % 13 === 0, completed: k % 11 === 10, started_at: iso(at - DAY), activated_at: iso(at - DAY), completed_at: k % 11 === 10 ? iso(at) : null, updated_at: iso(at), expiry_date: null });
  const build = () => {
    data = {
      users: Array.from({ length: 400 }, (_, k) => ({ id: 1000 + k, first_name: `Student`, last_name: String(k), full_name: `Student ${k}`, email: `student${k}@example.com`, roles: k < 2 ? ['site_admin'] : [], avatar_url: null, bio: null, company: k % 3 ? null : 'Acme', headline: null, affiliate_code: null, external_source: null, custom_profile_fields: [{ label: 'Country', value: 'MK' }], administered_course_ids: [], created_at: iso(T0 - (400 - k) * DAY) })),
      courses: Array.from({ length: 6 }, (_, k) => ({ id: 20 + k, name: `Course ${k}`, slug: `course-${k}`, subtitle: null, product_id: 300 + k, description: 'Learn things', keywords: 'data', duration: `${k + 1} hours`, reviews_enabled: true, user_id: 1000, instructor_id: 5, chapter_ids: [1, 2, 3], administrator_user_ids: [1000] })),
      enrollments: Array.from({ length: 900 }, (_, k) => enrollment(k)),
      orders: Array.from({ length: 150 }, (_, k) => ({ id: 9000 + k, created_at: iso(T0 + k * 7200000), user_id: 1000 + (k % 400), user_email: `student${k % 400}@example.com`, user_name: `Student ${k % 400}`, product_name: `Course ${k % 6}`, product_id: 300 + (k % 6), amount_dollars: 49 + (k % 6), amount_cents: (49 + (k % 6)) * 100, subscription: k % 10 === 0, coupon_code: k % 7 ? null : 'NEWYEAR', coupon_id: k % 7 ? null : 4, affiliate_referral_code: null, status: k % 25 ? 'complete' : 'refunded', items: [{ product_id: 300 + (k % 6), amount_cents: (49 + (k % 6)) * 100 }] })),
      products: Array.from({ length: 7 }, (_, k) => ({ id: 300 + k, created_at: iso(T0 - 200 * DAY), productable_id: 20 + k, productable_type: k < 6 ? 'Course' : 'Bundle', price: `${49 + k}.0`, position: k, status: 'published', name: `Course ${k}`, private: false, hidden: k === 6, subscription: false, days_until_expiry: null, has_certificate: k % 2 === 0, collection_ids: [], slug: `course-${k}`, product_prices: [{ id: k, price: `${49 + k}.0`, currency: 'USD' }] })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers['x-auth-api-key'] !== KEY || req.headers['x-auth-subdomain'] !== SUBDOMAIN) return { status: 401, json: { error: 'Invalid API key or subdomain' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    const p = req.path.replace(/^\/api\/public\/v1\//, '').replace(/\/+$/, '');
    if (!data[p]) return { status: 404, json: { error: 'Not found' } };
    const limit = Number(req.query.get('limit') ?? 25);
    if (!(limit >= 1 && limit <= 250)) return { status: 400, json: { error: 'limit must be between 1 and 250' } };
    let rows = data[p];
    const after = req.query.get('query[updated_after]');
    if (p === 'enrollments' && after) rows = rows.filter((e) => Date.parse(e.updated_at) >= Date.parse(after));
    const n = Number(req.query.get('page') ?? 1);
    const total = Math.max(1, Math.ceil(rows.length / limit));
    return { json: { items: rows.slice((n - 1) * limit, n * limit), meta: { pagination: { current_page: n, next_page: n < total ? n + 1 : null, prev_page: n > 1 ? n - 1 : null, total_pages: total, total_items: rows.length, entries_info: '' } } } };
  };

  return {
    key: KEY,
    subdomain: SUBDOMAIN,
    origin: ORIGIN,
    handler,
    // Eight enrollments change (progress made) and a new order.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      for (let k = 0; k < 8; k += 1) Object.assign(data.enrollments[k * 10], { percentage_completed: 0.95, updated_at: iso(now - (8 - k) * 60000) });
      data.orders.push({ ...data.orders[0], id: 9150, created_at: iso(now) });
    },
  };
};

module.exports = { createThinkificApi, ORIGIN };
