'use strict';
// Recorded SendGrid API (v3) for the tests: an account with contact lists,
// segments, single sends, templates, suppressions and daily stats, in the
// shape of SendGrid's API reference, served the way the endpoints answer: a
// bearer API key, Marketing lists with page_size and _metadata.next (an
// absolute link with page_token), suppressions with limit (at most 500),
// offset and start_time (Unix seconds, inclusive), stats by day from
// start_date to end_date, errors as { errors: [{ field, message }] }, and one
// 429. Suppression and stats times are relative to today, so the test reads
// the last 30 days. Not captured from a real account.

const KEY = 'SG.recorded.sample-key';
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const SUPPRESSIONS = { bounces: 1200, blocks: 40, spam_reports: 12, invalid_emails: 25, unsubscribes: 300 };

const createSendgridApi = () => {
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const FROM = NOW - 30 * DAY;
  let supp;
  let calls = 0;
  const entry = (kind, k, sec) => ({ created: sec, email: `${kind}${k}@example.com`, ...(kind === 'unsubscribes' ? {} : { reason: kind === 'bounces' ? '550 5.1.1 The email account that you tried to reach does not exist.' : `${kind} reason`, status: kind === 'bounces' ? '5.1.1' : '' }) });
  const build = () => {
    supp = Object.fromEntries(Object.entries(SUPPRESSIONS).map(([kind, n]) => [kind, Array.from({ length: n }, (_, k) => entry(kind, k, Math.floor((FROM + 3600000 + (k * 28 * DAY) / n) / 1000)))]));
  };
  build();
  const lists = Array.from({ length: 1200 }, (_, k) => ({ id: `ca7a3796-e8a8-4029-9ccb-${String(k).padStart(12, '0')}`, name: `List ${k}`, contact_count: k * 3, _metadata: { self: `https://api.sendgrid.com/v3/marketing/lists/${k}` } }));
  const segments = Array.from({ length: 6 }, (_, k) => ({ id: `seg-${k}`, name: `Segment ${k}`, contacts_count: 100 + k, created_at: iso(NOW - 100 * DAY), sample_updated_at: iso(NOW - DAY), updated_at: iso(NOW - 2 * DAY), next_sample_update: iso(NOW + DAY), parent_list_ids: k % 2 ? [lists[k].id] : null, query_version: '2', status: { query_validation: 'VALID' } }));
  const singleSends = Array.from({ length: 230 }, (_, k) => ({ id: `ss-${k}`, name: `Newsletter ${k}`, status: ['draft', 'scheduled', 'triggered'][k % 3], categories: k % 4 ? [] : ['newsletter'], send_at: k % 3 === 2 ? iso(NOW - (230 - k) * DAY) : null, is_abtest: k % 10 === 0, created_at: iso(NOW - (300 - k) * DAY), updated_at: iso(NOW - (230 - k) * DAY) }));
  const templates = Array.from({ length: 15 }, (_, k) => ({ id: `d-${String(k).padStart(32, '0')}`, name: `Template ${k}`, generation: k % 3 ? 'dynamic' : 'legacy', updated_at: `${ymd(NOW - k * DAY)} 10:00:00`, versions: k % 5 ? [{ id: `v-${k}-a`, template_id: `d-${k}`, active: 1, name: 'v1', updated_at: '' }] : [] }));
  const stats = () => {
    const out = [];
    for (let d = NOW - 120 * DAY; d <= NOW; d += DAY) {
      const i = (d / DAY) % 9;
      out.push({ date: ymd(d), stats: [{ metrics: { blocks: i, bounce_drops: 0, bounces: i + 1, clicks: 40 + i, deferred: 2, delivered: 950 + i, invalid_emails: 0, opens: 400 + i, processed: 1000, requests: 1000, spam_report_drops: 0, spam_reports: i % 2, unique_clicks: 30 + i, unique_opens: 300 + i, unsubscribe_drops: 0, unsubscribes: i % 3 } }] });
    }
    return out;
  };

  const tokenPage = (req, rows, size, base) => {
    const asked = Number(req.query.get('page_size') || 100);
    if (asked > size) return { status: 400, json: { errors: [{ field: 'page_size', message: `page_size must be at most ${size}` }] } };
    const from = Number(req.query.get('page_token') || 0);
    const more = from + asked < rows.length;
    const extra = [...req.query.entries()].filter(([k]) => !['page_size', 'page_token'].includes(k));
    const link = (at) => `https://api.sendgrid.com/v3${base}?${new URLSearchParams([...extra, ['page_size', String(asked)], ['page_token', String(at)]])}`;
    return { json: { result: rows.slice(from, from + asked), _metadata: { self: link(from), ...(more ? { next: link(from + asked) } : {}), count: rows.length } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { errors: [{ field: null, message: 'authorization required' }] } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 1) }, json: { errors: [{ field: null, message: 'too many requests' }] } };
    const p = req.path.replace(/^\/v3/, '');
    if (p === '/user/account') return { json: { type: 'paid', reputation: 99.7 } };
    if (p === '/marketing/lists') return tokenPage(req, lists, 1000, p);
    if (p === '/marketing/segments/2.0') return { json: { results: segments } };
    if (p === '/marketing/singlesends') return tokenPage(req, singleSends, 100, p);
    if (p === '/templates') {
      const gens = (req.query.get('generations') || 'legacy').split(',');
      return tokenPage(req, templates.filter((t) => gens.includes(t.generation)), 200, p);
    }
    const m = /^\/suppression\/(bounces|blocks|spam_reports|invalid_emails|unsubscribes)$/.exec(p);
    if (m) {
      const limit = Number(req.query.get('limit') || 500);
      if (limit > 500) return { status: 400, json: { errors: [{ field: 'limit', message: 'limit must be at most 500' }] } };
      const offset = Number(req.query.get('offset') || 0);
      const start = req.query.get('start_time') ? Number(req.query.get('start_time')) : 0;
      const rows = supp[m[1]].filter((r) => r.created >= start).slice().sort((a, b) => b.created - a.created);
      return { json: rows.slice(offset, offset + limit) };
    }
    if (p === '/stats') {
      const a = req.query.get('start_date');
      if (!a) return { status: 400, json: { errors: [{ field: 'start_date', message: 'start_date is required' }] } };
      const b = req.query.get('end_date') || ymd(NOW);
      if (req.query.get('aggregated_by') !== 'day') return { status: 400, json: { errors: [{ field: 'aggregated_by', message: 'expected day' }] } };
      return { json: stats().filter((s) => s.date >= a && s.date <= b) };
    }
    return { status: 404, json: { errors: [{ field: null, message: 'resource not found' }] } };
  };

  return {
    config: { api_key: KEY, start_date: ymd(FROM) },
    handler,
    reset: build,
    // 3 new bounces and 2 new global unsubscribes.
    advance: () => {
      const now = Math.floor((Date.now() - 300000) / 1000);
      for (let k = 0; k < 3; k += 1) supp.bounces.push(entry('bounces', 5000 + k, now + k));
      for (let k = 0; k < 2; k += 1) supp.unsubscribes.push(entry('unsubscribes', 5000 + k, now + k));
    },
  };
};

module.exports = { createSendgridApi };
