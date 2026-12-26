'use strict';
// Recorded Buttondown REST API (v1) for the tests, written by hand in the
// shape of Buttondown's API reference (docs.buttondown.com); NOT captured
// from a real newsletter. Every name in it is made up.
//
// Authorization: Token <key>. Lists answer { results, next, previous, count }
// and take page and page_size; next is a whole URL. Errors are { detail }; one 429.

const ORIGIN = 'https://api.buttondown.com';
const KEY = 'buttondown_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createButtondownApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const subscribers = [];
  const add = (k) => subscribers.push({ id: `s-${1000 + k}`, email_address: `reader${k}@mail.example`, type: k % 7 ? 'regular' : 'unactivated', source: k % 2 ? 'api' : 'form', notes: '', tags: k % 4 ? [] : ['vip'], metadata: { plan: k % 3 ? 'free' : 'paid' }, referrer_url: '', utm_source: k % 5 ? '' : 'twitter', utm_medium: '', utm_campaign: '', creation_date: iso(T0 + k * HOUR) });
  for (let k = 0; k < 215; k += 1) add(k);
  const emails = [0, 1, 2, 3].map((k) => ({ id: `e-${k}`, subject: `Issue ${k}`, slug: `issue-${k}`, status: k === 3 ? 'draft' : 'sent', email_type: 'public', absolute_url: `https://buttondown.example/letter/issue-${k}`, secondary_id: k + 1, publish_date: k === 3 ? null : iso(T0 + k * 24 * HOUR), creation_date: iso(T0 + k * 24 * HOUR) }));
  const tags = [{ id: 't-1', name: 'vip', color: '#ff0000', description: 'Paying readers', creation_date: iso(T0) }];
  const page = (rows, req) => {
    const size = Math.min(Number(req.query.get('page_size') || 50), 100);
    const p = Number(req.query.get('page') || 1);
    const more = p * size < rows.length;
    return { json: { results: rows.slice((p - 1) * size, p * size), count: rows.length, previous: null, next: more ? `${ORIGIN}${req.path}?page=${p + 1}&page_size=${size}&ordering=creation_date` : null } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Token ${KEY}`) return { status: 401, json: { detail: 'Invalid token.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    if (req.path === '/v1/subscribers') return page(subscribers, req);
    if (req.path === '/v1/emails') return page(emails, req);
    if (req.path === '/v1/tags') return page(tags, req);
    return { status: 404, json: { detail: 'Not found.' } };
  };
  return { key: KEY, handler, advance: () => add(215) };
};

module.exports = { createButtondownApi, ORIGIN };
