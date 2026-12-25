'use strict';
// Recorded Toast API (ws-api.toasttab.com) for the tests, written by hand
// from Toast's developer guide and API reference (doc.toasttab.com), in the
// shape it documents. NOT captured from a real restaurant: every record here
// is sample data made up for the tests.
//
// A POST to /authentication/v1/authentication/login with { clientId,
// clientSecret, userAccessType } gives { token: { accessToken, expiresIn } };
// a wrong secret is a 401 { status, code, message }. Every other call sends
// the Bearer token and Toast-Restaurant-External-ID. ordersBulk takes startDate
// and endDate (on the change time, as 2025-01-01T00:00:00.000+0000), pageSize
// and page, and answers a JSON array; configuration lists page with a
// Toast-Next-Page-Token header and pageToken. One 429.

const ORIGIN = 'https://ws-api.toasttab.com';
const CLIENT_ID = 'recordedClientId0001';
const SECRET = 'recorded-client-secret-0000000001';
const RESTAURANT = '6e9c2b12-9f2a-4c1e-8a64-0b5d3c7e1f20';
const H = 3600000;
const T0 = Math.floor(Date.now() / 86400000) * 86400000 - 20 * 86400000;
const toast = (t) => new Date(t).toISOString().replace('Z', '+0000');
const yyyymmdd = (t) => Number(new Date(t).toISOString().slice(0, 10).replace(/-/g, ''));

const createToastApi = () => {
  let calls = 0;
  let logins = 0;
  const access = 'toast-access-token-1';
  const order = (k, at, changed = at + H / 2) => ({ guid: `ord-${String(k).padStart(5, '0')}`, entityType: 'Order', externalId: null, displayNumber: String(k), source: ['In Store', 'Online', 'Third Party'][k % 3], businessDate: yyyymmdd(at), numberOfGuests: 1 + (k % 4), voided: k % 50 === 49, deleted: false, server: { guid: `emp-${k % 8}`, entityType: 'RestaurantUser' }, diningOption: { guid: `do-${k % 3}`, entityType: 'DiningOption' }, revenueCenter: { guid: `rc-${k % 3}`, entityType: 'RevenueCenter' }, checks: [{ guid: `chk-${k}`, displayNumber: String(k), amount: 20 + (k % 10), taxAmount: 2, totalAmount: 22 + (k % 10), selections: [{ guid: `sel-${k}`, displayName: `Dish ${k % 12}`, quantity: 1, price: 20 + (k % 10) }], payments: [{ guid: `pay-${k}`, type: k % 2 ? 'CREDIT' : 'CASH', amount: 22 + (k % 10), tipAmount: k % 2 ? 3 : 0 }] }], openedDate: toast(at), closedDate: toast(at + H / 4), paidDate: toast(at + H / 4), createdDate: toast(at), modifiedDate: toast(changed) });
  const orders = Array.from({ length: 300 }, (_, k) => order(k, T0 + k * H));
  const employees = Array.from({ length: 8 }, (_, k) => ({ guid: `emp-${k}`, entityType: 'RestaurantUser', externalEmployeeId: `E${k}`, firstName: `Name${k}`, lastName: `Surname${k}`, chosenName: null, email: `emp${k}@restaurant.example.com`, deleted: k === 7, jobReferences: [{ guid: `job-${k % 3}`, entityType: 'RestaurantJob' }], createdDate: toast(T0 - 9e9), modifiedDate: toast(T0), deletedDate: k === 7 ? toast(T0) : toast(0) }));
  const jobs = ['Server', 'Cook', 'Host'].map((title, k) => ({ guid: `job-${k}`, entityType: 'RestaurantJob', title, code: title.toUpperCase(), defaultWage: [7.25, 18, 15][k], wageFrequency: 'HOURLY', tipped: k === 0, deleted: false, createdDate: toast(T0 - 9e9), modifiedDate: toast(T0) }));
  const diningOptions = Array.from({ length: 120 }, (_, k) => ({ guid: `do-${k}`, entityType: 'DiningOption', name: k < 3 ? ['Dine In', 'Take Out', 'Delivery'][k] : `Option ${k}`, behavior: k === 2 ? 'DELIVERY' : k === 1 ? 'TAKE_OUT' : 'DINE_IN', curbside: k === 5 }));
  const revenueCenters = ['Bar', 'Dining room', 'Patio'].map((name, k) => ({ guid: `rc-${k}`, entityType: 'RevenueCenter', name, description: '' }));
  const handler = (req) => {
    if (req.path === '/authentication/v1/authentication/login') {
      const b = req.body || {};
      if (req.method !== 'POST' || b.clientId !== CLIENT_ID || b.clientSecret !== SECRET || b.userAccessType !== 'TOAST_MACHINE_CLIENT') return { status: 401, json: { status: 401, code: 10010, message: 'Access Denied', messageKey: null, fieldName: null, link: null, requestId: 'req-1', developerMessage: 'Access Denied' } };
      logins += 1;
      return { json: { '@class': '.SuccessfulResponse', token: { tokenType: 'Bearer', scope: null, expiresIn: 86400, accessToken: access, idToken: null, refreshToken: null }, status: 'SUCCESS' } };
    }
    if (req.headers.authorization !== `Bearer ${access}`) return { status: 401, json: { status: 401, code: 10010, message: 'Access Denied' } };
    if (req.headers['toast-restaurant-external-id'] !== RESTAURANT) return { status: 403, json: { status: 403, code: 10007, message: 'Restaurant not authorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 429, message: 'Rate limit exceeded' } };
    if (req.path === '/orders/v2/ordersBulk') {
      const from = Date.parse(req.query.get('startDate') || '');
      const to = Date.parse(req.query.get('endDate') || '');
      if (!/\+0000$/.test(req.query.get('startDate') || '') || !(from < to)) return { status: 400, json: { status: 400, message: 'startDate and endDate are required, in the format yyyy-MM-ddTHH:mm:ss.SSS+0000' } };
      if (to - from > 31 * 86400000) return { status: 400, json: { status: 400, message: 'The time period must be one month or less' } };
      const size = Number(req.query.get('pageSize') ?? 100);
      const page = Number(req.query.get('page') ?? 1);
      const rows = orders.filter((o) => Date.parse(o.modifiedDate) >= from && Date.parse(o.modifiedDate) < to);
      return { json: rows.slice((page - 1) * size, page * size) };
    }
    if (req.path === '/labor/v1/employees') return { json: employees };
    if (req.path === '/labor/v1/jobs') return { json: jobs };
    const lists = { '/config/v2/diningOptions': diningOptions, '/config/v2/revenueCenters': revenueCenters };
    if (lists[req.path]) {
      const at = Number(req.query.get('pageToken') || 0);
      const rows = lists[req.path].slice(at, at + 100);
      return { headers: at + 100 < lists[req.path].length ? { 'toast-next-page-token': String(at + 100) } : {}, json: rows };
    }
    return { status: 404, json: { status: 404, message: 'Not found' } };
  };
  return {
    clientId: CLIENT_ID,
    secret: SECRET,
    restaurant: RESTAURANT,
    start: new Date(T0 - 5 * 86400000).toISOString().slice(0, 10),
    logins: () => logins,
    handler,
    // Two new orders and an old one voided.
    advance: () => {
      const now = Date.now();
      orders.push(order(300, now - 20 * 60000, now - 10 * 60000), order(301, now - 10 * 60000, now - 5 * 60000));
      orders[10] = { ...orders[10], voided: true, modifiedDate: toast(now - 60000) };
    },
  };
};

module.exports = { createToastApi, ORIGIN };
