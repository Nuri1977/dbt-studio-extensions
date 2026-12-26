'use strict';
// Recorded Resend API for the tests, written by hand in the shape of Resend's
// API reference (resend.com/docs/api-reference); NOT captured from a real
// team. Every name and address in it is made up.
//
// Bearer API key. Lists answer { object: 'list', has_more, data } and take
// limit (100 at most) and after (the last id of the page before). Errors are
// { statusCode, name, message }; one 429.

const ORIGIN = 'https://api.resend.com';
const AUTH = 'Bearer re_recorded_key';
const HOUR = 3600 * 1000;

const createResendApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString().replace('Z', '+00:00');
  const emails = [];
  const add = (k) => emails.unshift({ object: 'email', id: `em_${String(10000 - k).padStart(5, '0')}`, from: 'Acme <news@mail.example.com>', to: [`reader${k}@example.org`], cc: null, bcc: null, reply_to: k % 3 ? null : ['help@example.com'], subject: `Weekly note ${k}`, last_event: k % 25 ? 'delivered' : 'bounced', created_at: iso(T0 + k * HOUR), scheduled_at: null });
  for (let k = 0; k < 230; k += 1) add(k);
  const domains = [{ id: 'dom_1', name: 'mail.example.com', status: 'verified', region: 'us-east-1', created_at: iso(T0) }, { id: 'dom_2', name: 'news.example.net', status: 'pending', region: 'eu-west-1', created_at: iso(T0 + HOUR) }];
  const audiences = [{ id: 'aud_1', name: 'Newsletter', created_at: iso(T0) }, { id: 'aud_2', name: 'Beta testers', created_at: iso(T0 + HOUR) }];
  const contacts = {
    aud_1: Array.from({ length: 120 }, (_, k) => ({ id: `ct_1_${k}`, email: `person${k}@example.org`, first_name: `Pat${k}`, last_name: 'Doe', unsubscribed: k % 10 === 0, created_at: iso(T0 + k * HOUR) })),
    aud_2: [{ id: 'ct_2_0', email: 'tester@example.org', first_name: 'Sam', last_name: 'Lee', unsubscribed: false, created_at: iso(T0) }],
  };
  const broadcasts = [{ id: 'bc_1', name: 'Launch', audience_id: 'aud_1', status: 'sent', created_at: iso(T0), scheduled_at: null, sent_at: iso(T0 + HOUR) }];
  const list = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 20), 100);
    const after = q.get('after');
    const from = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
    const data = rows.slice(from, from + limit);
    return { json: { object: 'list', has_more: from + limit < rows.length, data } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { statusCode: 401, name: 'validation_error', message: 'API key is invalid' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { statusCode: 429, name: 'rate_limit_exceeded', message: 'Too many requests.' } };
    if (req.path === '/emails') return list(emails, req.query);
    if (req.path === '/domains') return list(domains, req.query);
    if (req.path === '/audiences') return list(audiences, req.query);
    if (req.path === '/broadcasts') return list(broadcasts, req.query);
    const m = req.path.match(/^\/audiences\/([^/]+)\/contacts$/);
    if (m && contacts[m[1]]) return list(contacts[m[1]], req.query);
    return { status: 404, json: { statusCode: 404, name: 'not_found', message: 'The requested endpoint does not exist.' } };
  };
  return { handler, advance: () => add(230) };
};

module.exports = { createResendApi, ORIGIN };
