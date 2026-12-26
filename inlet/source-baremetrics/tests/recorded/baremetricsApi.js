'use strict';
// Recorded Baremetrics REST API (v1) for the tests, written by hand in the
// shape of Baremetrics' API documentation (developers.baremetrics.com); NOT
// captured from a real account. Every name in it is made up.
//
// Bearer API key. Lists answer { <things>, meta: { pagination: { has_more,
// page, per_page } } } and take per_page and page (from 0). Times are Unix
// seconds. Errors are { error }; one 429.

const ORIGIN = 'https://api.baremetrics.com';
const KEY = 'bm_live_recorded';
const DAY = 86400;

const createBaremetricsApi = () => {
  let calls = 0;
  const T0 = Math.floor(Date.now() / 1000) - 400 * DAY;
  const sources = [{ id: 'src_stripe', provider: 'stripe', provider_id: 'acct_1' }, { id: 'src_manual', provider: 'baremetrics', provider_id: null }];
  const customers = { src_stripe: [], src_manual: [] };
  const addC = (sid, k) => customers[sid].push({ oid: `cus_${k}`, source_id: sid, source: sources.find((s) => s.id === sid).provider, email: `owner${k}@shop.example`, name: `Shop ${k}`, display_name: `Shop ${k}`, display_image: null, notes: null, ltv: 4900 * ((k % 12) + 1), is_active: k % 9 !== 0, created: T0 + k * DAY });
  for (let k = 0; k < 205; k += 1) addC('src_stripe', k);
  addC('src_manual', 0);
  const plans = { src_stripe: [{ oid: 'plan_pro', source_id: 'src_stripe', source: 'stripe', name: 'Pro', interval: 'month', interval_count: 1, trial_duration: 14, trial_duration_unit: 'day', active: true, amounts: [{ currency: 'USD', symbol: '$', amount: 4900 }] }], src_manual: [] };
  const subs = { src_stripe: [{ oid: 'sub_1', source_id: 'src_stripe', source: 'stripe', customer: { oid: 'cus_1', email: 'owner1@shop.example' }, plan: { oid: 'plan_pro', name: 'Pro' }, quantity: 1, active: true, discount: null, addons: [], started_at: T0 + DAY, canceled_at: null, created_at: T0 + DAY }], src_manual: [] };
  const page = (key, rows, q) => {
    const size = Math.min(Number(q.get('per_page') || 30), 200);
    const p = Number(q.get('page') || 0);
    return { json: { [key]: rows.slice(p * size, (p + 1) * size), meta: { pagination: { has_more: (p + 1) * size < rows.length, page: p, per_page: size } } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: 'Unauthorized. Invalid API key.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    if (req.path === '/v1/sources') return page('sources', sources, req.query);
    const m = req.path.match(/^\/v1\/([^/]+)\/(customers|subscriptions|plans)$/);
    if (m && customers[m[1]]) {
      const table = { customers, subscriptions: subs, plans }[m[2]];
      return page(m[2], table[m[1]], req.query);
    }
    return { status: 404, json: { error: 'Not found' } };
  };
  return { handler, advance: () => { customers.src_stripe[2].is_active = false; addC('src_manual', 1); } };
};

module.exports = { createBaremetricsApi, ORIGIN };
