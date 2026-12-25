'use strict';
// Recorded Teachable Public API v1 for the tests, written by hand in the
// shape of Teachable's API reference (docs.teachable.com); NOT captured from
// a real school. Every name in it is made up; amounts are in cents.
//
// apiKey header. Lists take page and per and answer { <items>, meta: { page,
// number_of_pages, total } }; transactions take start (a time). Errors are
// { message }; one 429 on the way.

const ORIGIN = 'https://developers.teachable.com';
const KEY = 'teachable_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createTeachableApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const courses = [0, 1, 2].map((k) => ({ id: 100 + k, name: `Course ${k}`, heading: 'Learn it', description: 'About', is_published: k !== 2, image_url: null }));
  const users = Array.from({ length: 140 }, (_, k) => ({ id: 5000 + k, email: `student${k}@mail.example`, name: `Student ${k}` }));
  const plans = [0, 1, 2].map((k) => ({ id: 900 + k, name: `Plan ${k}`, course_id: 100 + k, price: [4900, 9900, 0][k], currency: 'USD', frequency: { type: 'one_time' }, free_trial_length: null, enrollment_cap: null, created_at: iso(NOW - 300 * 24 * HOUR), updated_at: iso(NOW - 10 * 24 * HOUR) }));
  const tx = (k, t) => ({ id: 70000 + k, user_id: 5000 + (k % 140), sale_id: 80000 + k, pricing_plan_id: plans[k % 2].id, course_id: plans[k % 2].course_id, status: k % 19 === 7 ? 'refunded' : 'paid', currency: 'USD', charge: plans[k % 2].price, final_price: plans[k % 2].price, revenue: plans[k % 2].price - 300, tax_charge: 0, affiliate_fees: 0, author_fees: 0, has_chargeback: false, refunded_at: k % 19 === 7 ? iso(t + 24 * HOUR) : null, created_at: iso(t), purchased_at: iso(t) });
  // 110 transactions, one every 16 hours.
  const txs = Array.from({ length: 110 }, (_, k) => tx(k, NOW - (110 - k) * 16 * HOUR));

  const paged = (key, rows, q) => {
    const page = Number(q.get('page') || 1);
    const per = Number(q.get('per') || 20);
    return { json: { [key]: rows.slice((page - 1) * per, page * per), meta: { total: rows.length, page, from: (page - 1) * per + 1, to: Math.min(page * per, rows.length), per_page: per, number_of_pages: Math.max(1, Math.ceil(rows.length / per)) } } };
  };
  const handler = (req) => {
    if (req.headers.apikey !== KEY) return { status: 401, json: { message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    const p = req.path.replace('/v1', '');
    if (p === '/transactions') {
      const start = req.query.get('start');
      if (start && Number.isNaN(Date.parse(start))) return { status: 400, json: { message: 'Invalid start' } };
      // Teachable filters by day, so a whole day comes back.
      const from = start ? `${start.slice(0, 10)}T00:00:00.000Z` : '';
      return paged('transactions', txs.filter((t) => t.created_at >= from), req.query);
    }
    const rows = { '/courses': ['courses', courses], '/users': ['users', users], '/pricing_plans': ['pricing_plans', plans] }[p];
    if (rows) return paged(rows[0], rows[1], req.query);
    return { status: 404, json: { message: 'Not found' } };
  };

  return { key: KEY, handler, advance: () => { txs.push(tx(110, NOW + HOUR)); users.push({ id: 5140, email: 'new@mail.example', name: 'New' }); } };
};

module.exports = { createTeachableApi, ORIGIN };
