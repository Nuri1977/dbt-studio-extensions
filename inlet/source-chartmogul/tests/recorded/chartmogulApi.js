'use strict';
// Recorded ChartMogul API (v1) for the tests, written by hand from
// ChartMogul's own API reference (dev.chartmogul.com/reference), in the shape
// it documents. NOT captured from a real account: every record here is
// sample data made up for the tests.
//
// https://api.chartmogul.com/v1, signed in with HTTP basic, the API key as
// the user name and an empty password; a wrong key is a 401 { error }.
// GET /account is the account. GET /customers and GET /activities answer
// { entries, has_more, cursor }, GET /plans { plans, has_more, cursor }; all
// take per_page (at most 200) and cursor; activities also start-date (on or
// after) and come oldest first. Fields of customers and activities are
// spelled with dashes (customer-since, activity-mrr ...).
// GET /data_sources answers { data_sources }. One 429 on the way.

const ORIGIN = 'https://api.chartmogul.com';
const KEY = 'recordedchartmogulkey0000000000000001';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();
const TYPES = ['new_biz', 'expansion', 'contraction', 'churn', 'reactivation', 'new_biz'];
const cus = (k) => `cus_${String(k).padStart(8, '0')}-0000-4000-8000-000000000000`;

const createChartmogulApi = () => {
  let data;
  let calls = 0;
  // Activity k: one every 8 hours from 30 days before the start date, so 90
  // of 900 are older than 2025-01-01.
  const activity = (k, t = T0 - 30 * DAY + k * 8 * HOUR) => {
    const type = TYPES[k % 6];
    const move = { new_biz: 4900, expansion: 2000, contraction: -1000, churn: -4900, reactivation: 4900 }[type];
    return { uuid: `act_${String(k).padStart(8, '0')}`, date: iso(t), type, description: `customer ${type}`, 'activity-mrr': type === 'churn' ? 0 : 4900 + (k % 5) * 1000, 'activity-mrr-movement': move, 'activity-arr': type === 'churn' ? 0 : (4900 + (k % 5) * 1000) * 12, currency: 'EUR', 'customer-uuid': cus(k % 450), 'customer-external-id': `ext_${k % 450}`, 'customer-name': `Customer ${k % 450}`, 'subscription-external-id': `sub_${k}`, 'plan-external-id': `plan_${k % 12}`, 'billing-connector-uuid': 'ds_stripe' };
  };
  const customer = (k) => ({ id: 100000 + k, uuid: cus(k), external_id: `ext_${k}`, name: `Customer ${k}`, email: `customer${k}@example.com`, company: k % 2 ? `Company ${k}` : '', status: ['Active', 'Past Due', 'Cancelled', 'Active', 'Working Lead'][k % 5], 'customer-since': k % 5 === 4 ? null : iso(T0 - (400 - k % 400) * DAY), lead_created_at: iso(T0 - (420 - k % 400) * DAY), free_trial_started_at: k % 3 ? null : iso(T0 - (410 - k % 400) * DAY), mrr: k % 5 === 2 ? 0 : 4900 + (k % 5) * 1000, arr: k % 5 === 2 ? 0 : (4900 + (k % 5) * 1000) * 12, currency: 'EUR', 'currency-sign': '€', country: ['MK', 'DE', 'US'][k % 3], state: null, city: ['Skopje', 'Berlin', 'Austin'][k % 3], zip: null, 'billing-system-type': 'Stripe', 'billing-system-url': `https://dashboard.stripe.com/customers/cus_${k}`, 'chartmogul-url': `https://app.chartmogul.com/#customers/${100000 + k}`, data_source_uuid: 'ds_stripe', data_source_uuids: ['ds_stripe'], external_ids: [`ext_${k}`], attributes: { tags: k % 4 ? [] : ['vip'], custom: { seats: k % 20 } }, address: {} });
  const build = () => {
    data = {
      customers: Array.from({ length: 450 }, (_, k) => customer(k)),
      activities: Array.from({ length: 900 }, (_, k) => activity(k)),
      plans: Array.from({ length: 12 }, (_, k) => ({ uuid: `pl_${k}`, data_source_uuid: 'ds_stripe', name: `Plan ${k}`, interval_count: k % 4 === 3 ? 1 : 1, interval_unit: k % 4 === 3 ? 'year' : 'month', external_id: `plan_${k}` })),
      data_sources: [{ uuid: 'ds_stripe', name: 'Stripe', created_at: iso(T0 - 500 * DAY), status: 'idle', system: 'Stripe' }, { uuid: 'ds_import', name: 'Imported', created_at: iso(T0 - 100 * DAY), status: 'idle', system: 'Import API' }],
    };
  };
  build();

  const page = (req, rows, key) => {
    const per = Number(req.query.get('per_page') ?? 200);
    if (!(per >= 1 && per <= 200)) return { status: 400, json: { error: 'per_page must be between 1 and 200' } };
    const offset = req.query.get('cursor') ? Number(Buffer.from(req.query.get('cursor'), 'base64').toString()) : 0;
    const more = offset + per < rows.length;
    return { json: { [key]: rows.slice(offset, offset + per), has_more: more, cursor: more ? Buffer.from(String(offset + per)).toString('base64') : null } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`) return { status: 401, json: { error: 'Unauthorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too Many Requests' } };
    const p = req.path.replace(/\/+$/, '');
    if (p === '/v1/account') return { json: { name: 'Acme SaaS', currency: 'EUR', time_zone: 'Europe/Skopje', week_start_on: 'monday' } };
    if (p === '/v1/customers') return page(req, data.customers, 'entries');
    if (p === '/v1/plans') return page(req, data.plans, 'plans');
    if (p === '/v1/data_sources') return { json: { data_sources: data.data_sources } };
    if (p === '/v1/activities') {
      const since = req.query.get('start-date') ? Date.parse(req.query.get('start-date')) : 0;
      if (Number.isNaN(since)) return { status: 400, json: { error: 'Invalid start-date' } };
      return page(req, data.activities.filter((a) => Date.parse(a.date) >= since).sort((a, b) => a.date.localeCompare(b.date)), 'entries');
    }
    return { status: 404, json: { error: 'Not found' } };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Four new activities, a new customer and a new plan.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 4; k += 1) data.activities.push(activity(900 + k, now - (4 - k) * 60000));
      data.customers.push(customer(450));
      data.plans.push({ ...data.plans[0], uuid: 'pl_12', name: 'Plan 12', external_id: 'plan_12' });
    },
  };
};

module.exports = { createChartmogulApi, ORIGIN };
