'use strict';
// Recorded LearnWorlds API v2 for the tests, written by hand in the shape of
// LearnWorlds' API reference (www.learnworlds.dev); NOT captured from a real
// school. Every name in it is made up; times are seconds since 1970.
//
// Bearer access token and the Lw-Client header. Lists take page and
// items_per_page and answer { data, meta: { page, totalPages, totalItems } }.
// Errors are { success: false, errors: [{ message }] }; one 429 on the way.

const ORIGIN = 'https://academy.learnworlds.com';
const CLIENT = 'lw_recorded_client';
const TOKEN = 'lw_recorded_token';
const S = (t) => Math.floor(t / 1000);

const createLearnWorldsApi = () => {
  let calls = 0;
  const T0 = Date.UTC(2026, 1, 1);
  const user = (k) => ({ id: `u${String(k).padStart(4, '0')}`, email: `learner${k}@mail.example`, username: `learner${k}`, is_admin: k === 0, is_instructor: k === 1, is_suspended: false, signup_approval_status: 'approved', role: { level: 'user', name: 'User' }, tags: k % 4 ? [] : ['cohort-1'], utms: { utm_source: 'ads' }, fields: { company: `Co ${k}` }, created: S(T0 + k * 3600000), last_login: S(T0 + k * 3600000 + 86400000) });
  const users = Array.from({ length: 120 }, (_, k) => user(k));
  const courses = Array.from({ length: 5 }, (_, k) => ({ id: `course-${k}`, title: `Course ${k}`, description: null, access: k === 4 ? 'free' : 'paid', price: k === 4 ? 0 : 99, original_price: 129, discount_price: null, categories: ['data'], author: { name: 'Teacher' }, identifiers: {}, created: S(T0), modified: S(T0 + k * 86400000) }));
  const bundles = [{ id: 'bundle-1', title: 'All access', description: null, price: 299, products: [{ id: 'course-0', type: 'course' }, { id: 'course-1', type: 'course' }], created: S(T0), modified: S(T0) }];
  const payments = Array.from({ length: 60 }, (_, k) => ({ id: `pay-${k}`, user_id: `u${String(k).padStart(4, '0')}`, product: { id: courses[k % 4].id, name: courses[k % 4].title, type: 'course' }, price: 99, currency: 'EUR', type: 'payment', gateway: 'stripe', coupon: k % 10 ? null : 'WELCOME', refunded: k === 13, invoice_url: null, created: S(T0 + k * 86400000) }));
  const tables = { '/admin/api/v2/users': users, '/admin/api/v2/courses': courses, '/admin/api/v2/bundles': bundles, '/admin/api/v2/payments': payments };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { success: false, errors: [{ code: 401, message: 'Invalid access token' }] } };
    if (req.headers['lw-client'] !== CLIENT) return { status: 403, json: { success: false, errors: [{ code: 403, message: 'Lw-Client header is missing or wrong' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { success: false, errors: [{ code: 429, message: 'Too many requests' }] } };
    const rows = tables[req.path];
    if (!rows) return { status: 404, json: { success: false, errors: [{ code: 404, message: 'Not found' }] } };
    const page = Number(req.query.get('page') || 1);
    const per = Number(req.query.get('items_per_page') || 20);
    return { json: { data: rows.slice((page - 1) * per, page * per), meta: { page, totalItems: rows.length, totalPages: Math.max(1, Math.ceil(rows.length / per)), itemsPerPage: per } } };
  };

  return { client: CLIENT, token: TOKEN, handler, advance: () => { users.push(user(120)); } };
};

module.exports = { createLearnWorldsApi, ORIGIN };
