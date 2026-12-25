'use strict';
// Recorded Smile.io API (v1) for the tests, written by hand in the shape of
// Smile.io's API reference (docs.smile.io); NOT captured from a real program.
// Every name in it is made up.
//
// "Authorization: Bearer <private key>". Lists take limit (at most 250),
// cursor and (most of them) updated_at_min (ISO time), and answer
// { <objects>: [...], metadata: { next_cursor, previous_cursor } }. Errors are
// { error: { code, message } }; one 429 on the way.

const ORIGIN = 'https://api.smile.io';
const KEY = 'smile_recorded_private_key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const fail = (status, code, message) => ({ status, json: { error: { code, message } } });

const createSmileApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const customer = (k, t) => ({ id: 100000 + k, first_name: `First${k}`, last_name: `Last${k}`, email: `c${k}@mail.example`, date_of_birth: k % 3 ? null : '1990-05-01', points_balance: 10 * k, referral_url: `https://i.refs.cc/r${k}`, vip_tier_id: k % 2 ? 5 : null, state: 'candidate', created_at: iso(MIDNIGHT - 400 * DAY), updated_at: iso(t) });
  // 300 customers, one changed every 6 hours over the last 75 days.
  const customers = Array.from({ length: 300 }, (_, k) => customer(k, MIDNIGHT - (299 - k) * 6 * HOUR + HOUR));
  const tx = (k, t) => ({ id: 200000 + k, customer_id: 100000 + (k % 300), points_change: k % 5 ? 50 : -500, description: k % 5 ? 'Placed an order' : 'Redeemed a reward', internal_note: null, created_at: iso(t), updated_at: iso(t) });
  // 200 points transactions, one every 8 hours.
  const txs = Array.from({ length: 200 }, (_, k) => tx(k, MIDNIGHT - (199 - k) * 8 * HOUR + HOUR));
  const rewards = Array.from({ length: 40 }, (_, k) => ({ id: 300000 + k, customer_id: 100000 + k, fulfillment_status: 'issued', name: '$5 off coupon', code: `SMILE-${k}`, image_url: null, action_text: 'Use this discount code', action_url: null, usage_instructions: 'Use at checkout', expires_at: null, used_at: k % 2 ? iso(MIDNIGHT - (39 - k) * DAY + 2 * HOUR) : null, created_at: iso(MIDNIGHT - (39 - k) * DAY + HOUR), updated_at: iso(MIDNIGHT - (39 - k) * DAY + HOUR) }));
  const products = Array.from({ length: 4 }, (_, k) => ({ id: 400 + k, exchange_type: k === 3 ? 'variable' : 'fixed', exchange_description: `${500 * (k + 1)} points`, points_price: 500 * (k + 1), variable_points_step: k === 3 ? 100 : null, variable_points_step_reward_value: k === 3 ? 1 : null, variable_points_min: null, variable_points_max: null, reward: { id: 50 + k, name: `$${5 * (k + 1)} off` }, created_at: iso(MIDNIGHT - 300 * DAY), updated_at: iso(MIDNIGHT - 60 * DAY) }));

  const list = (req, key, rows) => {
    const limit = Number(req.query.get('limit') || 50);
    if (limit > 250) return fail(400, 'invalid_parameter', 'limit must be 250 or less');
    const min = req.query.get('updated_at_min');
    if (min && Number.isNaN(Date.parse(min))) return fail(400, 'invalid_parameter', 'updated_at_min is not a date');
    const kept = min ? rows.filter((r) => r.updated_at >= iso(Date.parse(min))) : rows;
    const at = Number(req.query.get('cursor') ? Buffer.from(req.query.get('cursor'), 'base64').toString() : 0);
    const more = at + limit < kept.length;
    return { json: { [key]: kept.slice(at, at + limit), metadata: { next_cursor: more ? Buffer.from(String(at + limit)).toString('base64') : null, previous_cursor: null } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return fail(401, 'unauthorized', 'The API key is invalid');
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, ...fail(429, 'rate_limited', 'Too many requests') };
    const name = req.path.replace(/^\/v1\//, '');
    const table = { customers, points_transactions: txs, reward_fulfillments: rewards, points_products: products }[name];
    if (table) return list(req, name, table);
    return fail(404, 'not_found', 'Not found');
  };

  return {
    key: KEY,
    handler,
    // A customer earns points today: the customer changes and a transaction comes in.
    advance: () => {
      customers[5] = customer(5, MIDNIGHT + 2 * HOUR);
      customers.push(customer(300, MIDNIGHT + 3 * HOUR));
      txs.push(tx(200, MIDNIGHT + 2 * HOUR));
    },
  };
};

module.exports = { createSmileApi, ORIGIN };
