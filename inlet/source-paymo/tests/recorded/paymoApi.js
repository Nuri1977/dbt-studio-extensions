'use strict';
// Recorded Paymo API for the tests, written by hand in the shape of Paymo's
// API reference (github.com/paymoapp/api); NOT captured from a real company.
// Every name in it is made up.
//
// Basic sign-in with the API key as user name on https://app.paymoapp.com/api.
// Lists answer { <kind>: [...] } with no paging, and take a where filter such
// as updated_on>"2026-01-01T00:00:00Z". Errors are { message }; one 429.

const ORIGIN = 'https://app.paymoapp.com';
const KEY = 'paymo_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');

const createPaymoApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const stamp = (k) => ({ created_on: iso(T0 + k * HOUR), updated_on: iso(T0 + k * HOUR) });
  const users = [1, 2].map((k) => ({ id: k, name: `Lee ${k}`, email: `lee${k}@studio.example`, type: k === 1 ? 'Admin' : 'Employee', active: true, timezone: 'Europe/Skopje', price_per_hour: 40, ...stamp(0) }));
  const clients = [{ id: 10, name: 'Northwind', email: 'ap@northwind.example', city: 'Ohrid', country: 'MK', active: true, ...stamp(0) }];
  const projects = [{ id: 20, name: 'Website', code: 'WEB', client_id: 10, status_id: 1, active: true, billable: true, budget_hours: 100, price_per_hour: 50, users: [1, 2], managers: [1], ...stamp(0) }];
  const tasks = Array.from({ length: 6 }, (_, k) => ({ id: 300 + k, name: `Task ${k}`, code: `WEB-${k}`, project_id: 20, tasklist_id: 30, user_id: 1, complete: k < 2, billable: true, priority: 50, due_date: null, budget_hours: 8, users: [1], ...stamp(2 * k) }));
  const entries = [];
  const addEntry = (k, t) => entries.push({ id: 5000 + k, task_id: 300 + (k % 6), user_id: 1 + (k % 2), start_time: iso(t - HOUR), end_time: iso(t), date: iso(t).slice(0, 10), duration: 3600, description: 'Work', billed: false, invoice_item_id: null, created_on: iso(t), updated_on: iso(t) });
  for (let k = 0; k < 150; k += 1) addEntry(k, T0 + 2 * k * HOUR);
  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:X`).toString('base64')}`) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    if (req.path === '/api/me') return { json: { users: [users[0]] } };
    const kind = req.path.slice('/api/'.length);
    let rows = { users, clients, projects, tasks, entries }[kind];
    if (!rows) return { status: 404, json: { message: 'Not found' } };
    const where = req.query.get('where');
    if (where) {
      const m = /^updated_on>"([^"]+)"$/.exec(where);
      if (!m) return { status: 400, json: { message: `Bad where: ${where}` } };
      rows = rows.filter((r) => Date.parse(r.updated_on) > Date.parse(m[1]));
    }
    return { json: { [kind]: rows } };
  };
  return { key: KEY, handler, advance: () => addEntry(150, Date.now() - 1000) };
};

module.exports = { createPaymoApi, ORIGIN };
