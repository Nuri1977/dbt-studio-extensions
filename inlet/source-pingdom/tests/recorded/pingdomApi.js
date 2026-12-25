'use strict';
// Recorded Pingdom API (3.1) for the tests, written by hand in the shape of
// Pingdom's API reference (docs.pingdom.com/api); NOT captured from a real
// account. Every name in it is made up.
//
// Bearer token on https://api.pingdom.com/api/3.1. GET /checks answers
// { checks, counts } with limit and offset; /actions answers
// { actions: { alerts } } with from, to (seconds), limit (at most 300) and
// offset, newest first; /alerting/contacts, /maintenance and /probes answer
// whole lists. Times are seconds. Errors are
// { error: { statuscode, statusdesc, errormessage } }; one 429.

const ORIGIN = 'https://api.pingdom.com';
const TOKEN = 'pingdom_recorded_token';
const HOUR = 3600;

const createPingdomApi = () => {
  let calls = 0;
  const T0 = Math.floor(Date.now() / 1000) - 20 * 24 * HOUR;
  const checks = Array.from({ length: 4 }, (_, k) => ({ id: 85000 + k, name: `Site ${k}`, hostname: `site${k}.example`, type: 'http', status: k === 3 ? 'paused' : 'up', resolution: 1, created: T0, lasterrortime: T0 + HOUR, lasttesttime: T0 + 2 * HOUR, lastresponsetime: 230, tags: [{ name: 'prod', type: 'u', count: 1 }] }));
  const alerts = [];
  const addAlert = (k, t) => alerts.unshift({ contactname: 'Ops', contactid: 11, checkid: 85000 + (k % 3), time: t, via: k % 2 ? 'email' : 'sms', status: 'sent', messageshort: 'down', messagefull: `Site ${k % 3} is down`, sentto: 'ops@site.example', charged: k % 2 === 0 });
  for (let k = 0; k < 320; k += 1) addAlert(k, T0 + k * HOUR);
  const contacts = [{ id: 11, name: 'Ops', type: 'user', paused: false, owner: true, notification_targets: { email: [{ address: 'ops@site.example', severity: 'HIGH' }] }, teams: [] }];
  const maintenance = [{ id: 3, description: 'Monthly patching', from: T0, to: T0 + 2 * HOUR, recurrencetype: 'month', repeatevery: 1, effectiveto: T0 + 365 * 24 * HOUR, checks: { uptime: [85000], tms: [] } }];
  const probes = [{ id: 1, name: 'Amsterdam', country: 'Netherlands', countryiso: 'NL', city: 'Amsterdam', region: 'EU', hostname: 's1.pingdom.com', ip: '185.70.10.1', ipv6: '', active: true }];
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: { statuscode: 401, statusdesc: 'Unauthorized', errormessage: 'Invalid token' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { statuscode: 429, statusdesc: 'Too Many Requests', errormessage: 'Request limit exceeded' } } };
    const q = req.query;
    const limit = Number(q.get('limit') || 1000);
    const offset = Number(q.get('offset') || 0);
    if (req.path === '/api/3.1/checks') return { json: { checks: checks.slice(offset, offset + limit), counts: { total: checks.length, limited: checks.length, filtered: checks.length } } };
    if (req.path === '/api/3.1/actions') {
      const from = Number(q.get('from') || 0);
      const to = Number(q.get('to') || 1e12);
      const rows = alerts.filter((a) => a.time >= from && a.time <= to);
      return { json: { actions: { alerts: rows.slice(offset, offset + Math.min(limit, 300)) } } };
    }
    if (req.path === '/api/3.1/alerting/contacts') return { json: { contacts } };
    if (req.path === '/api/3.1/maintenance') return { json: { maintenance } };
    if (req.path === '/api/3.1/probes') return { json: { probes } };
    return { status: 404, json: { error: { statuscode: 404, statusdesc: 'Not Found', errormessage: 'Not found' } } };
  };
  return { token: TOKEN, handler, advance: () => addAlert(320, Math.floor(Date.now() / 1000) - 10) };
};

module.exports = { createPingdomApi, ORIGIN };
