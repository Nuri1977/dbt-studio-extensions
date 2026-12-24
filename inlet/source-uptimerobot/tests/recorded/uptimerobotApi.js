'use strict';
// Recorded UptimeRobot API (v2) for the tests, written by hand in the shape of
// UptimeRobot's API documentation (uptimerobot.com/api); NOT captured from a
// real account. Every name in it is made up.
//
// https://api.uptimerobot.com/v2/<method>, POST, form encoded, with api_key
// and format=json in the form. Lists take offset and limit (at most 50) and
// answer { stat: 'ok', pagination: { offset, limit, total }, <things> }.
// getMonitors with logs=1 adds each monitor's logs, filtered by
// logs_start_date and logs_end_date (Unix seconds). A refused key answers 200
// with { stat: 'fail', error: { type, message } }; one 429 on the way.

const ORIGIN = 'https://api.uptimerobot.com';
const KEY = 'u1234567-recordedkey00000000000000';
const DAY = 86400;

const createUptimerobotApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const monitors = Array.from({ length: 120 }, (_, k) => ({ id: 780000 + k, friendly_name: `Site ${k}`, url: `https://site${k}.acme.example`, type: 1, sub_type: '', keyword_type: null, keyword_value: '', http_username: '', port: '', interval: 300, timeout: 30, status: k % 25 ? 2 : 9, create_datetime: NOW - 300 * DAY }));
  // Each monitor: one down and one up event a day over the last 10 days, for
  // the first 30 monitors only (the others have no logs).
  const logs = new Map(monitors.map((m, k) => [m.id, k < 30 ? Array.from({ length: 20 }, (_, j) => ({ id: m.id * 100 + j, type: j % 2 ? 2 : 1, datetime: NOW - (9 - Math.floor(j / 2)) * DAY + (j % 2) * 600, duration: 600, reason: { code: j % 2 ? '200' : '500', detail: j % 2 ? 'OK' : 'Internal Server Error' } })) : []]));
  const lists = {
    getAlertContacts: ['alert_contacts', Array.from({ length: 3 }, (_, k) => ({ id: `${k}`, friendly_name: `Contact ${k}`, type: 2, status: 2, value: `ops${k}@acme.example` }))],
    getMWindows: ['mwindows', [{ id: 55, user: 1, type: 3, friendly_name: 'Sunday patching', start_time: '03:00', duration: 60, value: '7', status: 1 }]],
    getPSPs: ['psps', [{ id: 901, friendly_name: 'Acme status', monitors: [0], sort: 1, status: 1, standard_url: 'https://stats.uptimerobot.com/abc', custom_url: '' }]],
  };

  const page = (rows, body) => {
    const limit = Number(body.limit || 50);
    if (limit > 50) return null;
    const offset = Number(body.offset || 0);
    return { pagination: { offset, limit, total: rows.length }, rows: rows.slice(offset, offset + limit) };
  };

  const handler = (req) => {
    calls += 1;
    const body = req.body || {};
    if (req.method !== 'POST') return { status: 405, json: { stat: 'fail', error: { type: 'method', message: 'Use POST' } } };
    if (body.api_key !== KEY) return { json: { stat: 'fail', error: { type: 'invalid_parameter', parameter_name: 'api_key', passed_value: body.api_key, message: 'api_key is invalid.' } } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { stat: 'fail', error: { type: 'rate_limit', message: 'Too many requests' } } };
    const method = req.path.replace(/^\/v2\//, '');
    if (method === 'getAccountDetails') return { json: { stat: 'ok', account: { email: 'ops@acme.example', monitor_limit: 50, up_monitors: 115, down_monitors: 0, paused_monitors: 5 } } };
    const bad = { json: { stat: 'fail', error: { type: 'invalid_parameter', message: 'limit should be at most 50' } } };
    if (method === 'getMonitors') {
      const p = page(monitors, body);
      if (!p) return bad;
      const from = Number(body.logs_start_date || 0);
      const to = Number(body.logs_end_date || Infinity);
      const rows = p.rows.map((m) => (body.logs === '1' ? { ...m, logs: logs.get(m.id).filter((l) => l.datetime >= from && l.datetime <= to).slice().reverse() } : m));
      return { json: { stat: 'ok', pagination: p.pagination, monitors: rows } };
    }
    if (!lists[method]) return { status: 404, json: { stat: 'fail', error: { type: 'not_found', message: 'Not found' } } };
    const [name, all] = lists[method];
    const p = page(all, body);
    if (!p) return bad;
    return { json: { stat: 'ok', pagination: p.pagination, [name]: p.rows } };
  };

  return {
    key: KEY,
    handler,
    // The first monitor went down an hour ago.
    advance: () => { logs.get(780000).push({ id: 78000099, type: 1, datetime: NOW + 3600, duration: 300, reason: { code: '503', detail: 'Service Unavailable' } }); },
  };
};

module.exports = { createUptimerobotApi, ORIGIN };
