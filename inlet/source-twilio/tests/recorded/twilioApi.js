'use strict';
// Recorded Twilio REST API (2010-04-01) for the tests: an account with
// messages, calls, recordings, phone numbers and daily usage records, in the
// shape of Twilio's API reference, served the way it answers: Basic auth with
// the Account SID (or an API key SID) and the token, PageSize (at most 1000)
// and next_page_uri, newest first, DateSent>=, StartTime>= and
// DateCreated>= filters to the day, dates in RFC 2822, prices as text,
// errors as { code, message, more_info, status }, and one 429. Times are
// relative to today, so the test reads the last 60 days. Not captured from a
// real account.

const ACCOUNT = 'AC00000000000000000000000000000001';
const TOKEN = 'recorded-twilio-auth-token';
const KEY = 'SK00000000000000000000000000000001';
const KEY_SECRET = 'recorded-twilio-key-secret';
const DAY = 86400000;
const MIN = 60000;
const rfc = (ms) => new Date(ms).toUTCString().replace('GMT', '+0000');
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const CATEGORIES = [['sms', 'SMS', 'messages'], ['sms-outbound', 'SMS outbound', 'messages'], ['calls', 'Voice minutes', 'minutes'], ['recordings', 'Voice recordings', 'minutes'], ['phonenumbers', 'Phone numbers', 'phone-numbers']];

const createTwilioApi = () => {
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const FROM = NOW - 60 * DAY;
  let data;
  let calls = 0;
  const sid = (p, k) => `${p}${String(k).padStart(32, '0')}`;
  const message = (k, at) => ({ sid: sid('SM', k), account_sid: ACCOUNT, messaging_service_sid: k % 3 ? sid('MG', 1) : null, from: '+15005550006', to: `+1555${String(1000000 + k).slice(-7)}`, direction: k % 4 ? 'outbound-api' : 'inbound', status: k % 25 === 0 ? 'undelivered' : 'delivered', body: `Message ${k}`, num_segments: String(1 + (k % 2)), num_media: '0', price: k % 4 ? '-0.00790' : null, price_unit: 'USD', error_code: k % 25 === 0 ? 30003 : null, error_message: k % 25 === 0 ? 'Unreachable destination handset' : null, api_version: '2010-04-01', date_created: rfc(at - 2000), date_sent: rfc(at), date_updated: rfc(at + 5000), uri: `/2010-04-01/Accounts/${ACCOUNT}/Messages/${sid('SM', k)}.json`, subresource_uris: { media: `/2010-04-01/Accounts/${ACCOUNT}/Messages/${sid('SM', k)}/Media.json` } });
  const call = (k, at) => ({ sid: sid('CA', k), account_sid: ACCOUNT, parent_call_sid: null, from: '+15005550006', to: `+1555${String(2000000 + k).slice(-7)}`, direction: k % 2 ? 'outbound-api' : 'inbound', status: k % 10 ? 'completed' : 'no-answer', answered_by: null, duration: k % 10 ? String(30 + k % 300) : '0', price: k % 10 ? '-0.01300' : null, price_unit: 'USD', start_time: rfc(at), end_time: rfc(at + (30 + k % 300) * 1000), date_created: rfc(at - 3000), date_updated: rfc(at + 400000) });
  const build = () => {
    data = {
      messages: Array.from({ length: 2600 }, (_, k) => message(k, FROM + 90 * MIN + k * 30 * MIN)),
      calls: Array.from({ length: 700 }, (_, k) => call(k, FROM + 45 * MIN + k * 100 * MIN)),
      recordings: Array.from({ length: 150 }, (_, k) => ({ sid: sid('RE', k), account_sid: ACCOUNT, call_sid: sid('CA', k * 4), conference_sid: null, status: 'completed', source: 'RecordVerb', channels: 1, duration: String(20 + k), price: '-0.00250', price_unit: 'USD', start_time: rfc(FROM + 45 * MIN + k * 400 * MIN), date_created: rfc(FROM + 46 * MIN + k * 400 * MIN), date_updated: rfc(FROM + 50 * MIN + k * 400 * MIN) })),
      incoming_phone_numbers: Array.from({ length: 4 }, (_, k) => ({ sid: sid('PN', k), account_sid: ACCOUNT, phone_number: `+1500555000${k}`, friendly_name: `(500) 555-000${k}`, status: 'in-use', capabilities: { voice: true, sms: k !== 3, mms: k === 0, fax: false }, sms_url: '', voice_url: 'https://example.com/voice', date_created: rfc(NOW - 400 * DAY), date_updated: rfc(NOW - 100 * DAY) })),
    };
  };
  build();
  const usage = () => {
    const out = [];
    for (let d = FROM - 30 * DAY; d <= NOW; d += DAY) for (const [category, description, unit] of CATEGORIES) out.push({ account_sid: ACCOUNT, api_version: '2010-04-01', category, description, start_date: ymd(d), end_date: ymd(d), count: String(10 + (d / DAY) % 7), count_unit: unit, usage: String(12 + (d / DAY) % 5), usage_unit: unit, price: (0.079 * (10 + (d / DAY) % 7)).toFixed(5), price_unit: 'usd', as_of: new Date(d).toISOString(), uri: '' });
    return out;
  };

  const page = (req, key, rows) => {
    const size = Number(req.query.get('PageSize') || 50);
    if (size > 1000) return { status: 400, json: { code: 20001, message: 'PageSize must be at most 1000', more_info: 'https://www.twilio.com/docs/errors/20001', status: 400 } };
    const p = Number(req.query.get('Page') || 0);
    const more = (p + 1) * size < rows.length;
    const keep = [...req.query.entries()].filter(([k]) => !['Page', 'PageSize', 'PageToken'].includes(k));
    const qs = (n) => new URLSearchParams([...keep, ['PageSize', String(size)], ['Page', String(n)], ['PageToken', `PA${n}x`]]).toString();
    return { json: { [key]: rows.slice(p * size, (p + 1) * size), page: p, page_size: size, start: p * size, end: Math.min((p + 1) * size, rows.length) - 1, uri: `${req.path}?${qs(p)}`, first_page_uri: `${req.path}?${qs(0)}`, previous_page_uri: p ? `${req.path}?${qs(p - 1)}` : null, next_page_uri: more ? `${req.path}?${qs(p + 1)}` : null } };
  };
  const onOrAfter = (req, param, field, rows) => {
    const v = req.query.get(`${param}>`);
    const from = v ? Date.parse(`${v}T00:00:00Z`) : -Infinity;
    return rows.filter((r) => Date.parse(r[field]) >= from).slice().reverse();
  };

  const handler = (req) => {
    const ok = [`Basic ${Buffer.from(`${ACCOUNT}:${TOKEN}`).toString('base64')}`, `Basic ${Buffer.from(`${KEY}:${KEY_SECRET}`).toString('base64')}`];
    if (!ok.includes(req.headers.authorization)) return { status: 401, json: { code: 20003, message: 'Authenticate', more_info: 'https://www.twilio.com/docs/errors/20003', status: 401 } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 20429, message: 'Too Many Requests', more_info: 'https://www.twilio.com/docs/errors/20429', status: 429 } };
    const base = `/2010-04-01/Accounts/${ACCOUNT}`;
    if (req.path === `${base}.json`) return { json: { sid: ACCOUNT, friendly_name: 'Rosetta sample', status: 'active', type: 'Full', date_created: rfc(NOW - 500 * DAY) } };
    if (!req.path.startsWith(`${base}/`)) return { status: 404, json: { code: 20404, message: 'The requested resource was not found', more_info: 'https://www.twilio.com/docs/errors/20404', status: 404 } };
    const p = req.path.slice(base.length);
    if (p === '/Messages.json') return page(req, 'messages', onOrAfter(req, 'DateSent', 'date_sent', data.messages));
    if (p === '/Calls.json') return page(req, 'calls', onOrAfter(req, 'StartTime', 'start_time', data.calls));
    if (p === '/Recordings.json') return page(req, 'recordings', onOrAfter(req, 'DateCreated', 'date_created', data.recordings));
    if (p === '/IncomingPhoneNumbers.json') return page(req, 'incoming_phone_numbers', data.incoming_phone_numbers);
    if (p === '/Usage/Records/Daily.json') {
      const a = req.query.get('StartDate') || ymd(NOW - 30 * DAY);
      const b = req.query.get('EndDate') || ymd(NOW);
      return page(req, 'usage_records', usage().filter((u) => u.start_date >= a && u.start_date <= b));
    }
    return { status: 404, json: { code: 20404, message: 'The requested resource was not found', more_info: 'https://www.twilio.com/docs/errors/20404', status: 404 } };
  };

  // Records on the day of the newest record of a list, from that day on.
  const sameDay = (rows, field) => {
    const newest = Math.max(...rows.map((r) => Date.parse(r[field])));
    const day = Math.floor(newest / DAY) * DAY;
    return rows.filter((r) => Date.parse(r[field]) >= day).length;
  };

  return {
    config: { account_sid: ACCOUNT, secret: TOKEN, start_date: ymd(FROM) },
    keyConfig: { account_sid: ACCOUNT, api_key_sid: KEY, secret: KEY_SECRET, start_date: ymd(FROM) },
    handler,
    reset: build,
    // Rows the incremental sync reads again (the filters are by day).
    again: () => ({ messages: sameDay(data.messages, 'date_sent'), calls: sameDay(data.calls, 'start_time'), recordings: sameDay(data.recordings, 'date_created') }),
    // 4 new messages and 2 new calls.
    advance: () => {
      const now = Date.now() - 300000;
      for (let k = 0; k < 4; k += 1) data.messages.push(message(5000 + k, now + k * 1000));
      for (let k = 0; k < 2; k += 1) data.calls.push(call(5000 + k, now + k * 1000));
    },
  };
};

module.exports = { createTwilioApi };
