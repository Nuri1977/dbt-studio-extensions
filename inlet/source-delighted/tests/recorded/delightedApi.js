'use strict';
// Recorded Delighted REST API (v1) for the tests, written by hand in the
// shape of Delighted's own API reference (app.delighted.com/docs/api); it is
// sample data, NOT captured from a real account. Every name and address is
// made up.
//
// https://api.delighted.com/v1, signed in with HTTP basic auth: the API key
// as the user name and an empty password. Lists are plain JSON arrays.
// survey_responses, unsubscribes and bounces page with page (from 1) and
// per_page (default 20, at most 100) and filter with since and until (Unix
// seconds, both inclusive); survey responses also with updated_since and
// updated_until (on updated_at, which is null for a response never
// changed), sorted by order (asc, desc, asc:updated_at, desc:updated_at;
// oldest created first by default). people pages with a cursor: the next
// page is the rel="next" link of the Link header (with a page_info
// cursor), there only while more follow. Errors as { status, message,
// errors }; one 429 with Retry-After on the way.

const ORIGIN = 'https://api.delighted.com';
const KEY = 'recorded-delighted-api-key';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { responses: 1250, people: 600, unsubscribes: 235, bounces: 140 };

const unix = (t) => Math.floor(t / 1000);
const fail = (status, message, errors, headers) => ({ status, headers, json: { status, message, ...(errors ? { errors } : {}) } });
const TYPES = ['nps', 'nps', 'nps', 'csat', 'ces', 'smileys'];

const createDelightedApi = () => {
  let data;
  let calls = 0;

  const response = (k, created, updated) => {
    const type = TYPES[k % TYPES.length];
    return {
      id: String(100000 + k),
      person: String(500000 + (k % COUNTS.people)),
      survey_type: type,
      score: type === 'nps' ? k % 11 : type === 'csat' || type === 'smileys' ? 1 + (k % 5) : 1 + (k % 7),
      comment: k % 3 ? `Sample comment ${k}` : null,
      permalink: `https://app.delighted.com/r/sample${k}`,
      created_at: unix(created),
      updated_at: updated === null ? null : unix(updated),
      person_properties: k % 2 ? { plan: ['Starter', 'Pro'][k % 2], country: 'Example Land' } : null,
      notes: updated !== null && k % 8 === 0 ? [{ id: String(9000 + k), text: 'Followed up', user_email: 'team@example.com', created_at: unix(updated) }] : [],
      tags: k % 5 === 0 ? ['sample', `tag${k % 3}`] : [],
      additional_answers: k % 6 === 0 ? [{ id: String(7000 + k), value: { free_response: null, scale: null, select_one: { id: 'opt1', text: 'Yes' }, select_many: null }, question: { id: 'enum_q1', type: 'select_one', text: 'Would you buy again?' } }] : [],
    };
  };

  const person = (k, created) => ({
    id: String(500000 + k),
    email: `person${k}@example.com`,
    name: `Person ${k}`,
    created_at: unix(created),
    phone_number: k % 4 ? null : `+1555010${String(k % 1000).padStart(4, '0')}`,
    last_sent_at: unix(created + 2 * DAY),
    last_responded_at: k % 3 ? unix(created + 3 * DAY) : null,
    next_survey_scheduled_at: k % 7 ? null : unix(created + 90 * DAY),
  });

  const build = () => {
    // Responses: the first 50 created in 2024 (every tenth changed in
    // 2025), then one every six hours; every fourth of those changed three
    // days after it was created.
    const responses = Array.from({ length: COUNTS.responses }, (_, k) => {
      if (k < 50) return response(k, T0 - (60 - k) * DAY, k % 10 === 0 ? T0 + (k + 1) * DAY : null);
      const created = T0 + (k - 50) * 6 * HOUR;
      return response(k, created, k % 4 === 0 ? created + 3 * DAY : null);
    });
    const people = Array.from({ length: COUNTS.people }, (_, k) => person(k, T0 - 100 * DAY + k * 12 * HOUR));
    // Unsubscribes and bounces: the first 30 (20) in 2024, then one a day.
    const unsubscribes = Array.from({ length: COUNTS.unsubscribes }, (_, k) => ({ person_id: String(500000 + k), email: `person${k}@example.com`, name: `Person ${k}`, unsubscribed_at: unix(k < 30 ? T0 - (40 - k) * DAY : T0 + (k - 30) * DAY + HOUR) }));
    const bounces = Array.from({ length: COUNTS.bounces }, (_, k) => ({ person_id: String(500300 + (k % 120)), email: `person${300 + (k % 120)}@example.com`, name: `Person ${300 + (k % 120)}`, bounced_at: unix(k < 20 ? T0 - (30 - k) * DAY : T0 + (k - 20) * DAY + 2 * HOUR) }));
    data = { responses, people, unsubscribes, bounces };
  };
  build();

  const int = (req, name) => {
    if (!req.query.has(name)) return null;
    const v = req.query.get(name);
    return /^\d+$/.test(v) ? Number(v) : NaN;
  };

  // page and per_page, as Delighted pages survey responses, unsubscribes
  // and bounces.
  const paged = (req, rows) => {
    const perPage = Math.min(int(req, 'per_page') ?? 20, 100);
    const page = int(req, 'page') ?? 1;
    if (Number.isNaN(perPage) || Number.isNaN(page) || page < 1 || perPage < 1) return fail(422, 'Unprocessable Entity', { page: ['must be a positive integer'] });
    return { json: rows.slice((page - 1) * perPage, page * perPage) };
  };

  // since/until on a field (inclusive); NaN means a bad parameter.
  const between = (req, rows, field, from = 'since', to = 'until') => {
    const a = int(req, from);
    const b = int(req, to);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return rows.filter((r) => (a === null || (r[field] !== null && r[field] >= a)) && (b === null || (r[field] !== null && r[field] <= b)));
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`) return fail(401, 'Invalid API key');
    calls += 1;
    if (calls === 4) return fail(429, 'Too Many Requests', null, { 'retry-after': '1' });
    if (req.method !== 'GET') return fail(405, 'Method Not Allowed');
    const p = req.path.replace(/^\/v1/, '');
    if (p === '/survey_responses.json') {
      let rows = between(req, data.responses, 'created_at');
      rows = rows && between(req, rows, 'updated_at', 'updated_since', 'updated_until');
      if (!rows) return fail(422, 'Unprocessable Entity', { since: ['must be a Unix timestamp'] });
      const order = req.query.get('order') || 'asc';
      const [dir, field] = order.split(':');
      if (!['asc', 'desc'].includes(dir) || (field && field !== 'updated_at')) return fail(422, 'Unprocessable Entity', { order: ['is not valid'] });
      const by = field || 'created_at';
      rows = rows.slice().sort((x, y) => ((x[by] ?? 0) - (y[by] ?? 0)) || x.id.localeCompare(y.id));
      if (dir === 'desc') rows.reverse();
      return paged(req, rows);
    }
    if (p === '/unsubscribes.json' || p === '/bounces.json') {
      const unsub = p === '/unsubscribes.json';
      const field = unsub ? 'unsubscribed_at' : 'bounced_at';
      const rows = between(req, unsub ? data.unsubscribes : data.bounces, field);
      if (!rows) return fail(422, 'Unprocessable Entity', { since: ['must be a Unix timestamp'] });
      return paged(req, rows.slice().sort((x, y) => x[field] - y[field]));
    }
    if (p === '/people.json') {
      if (req.query.has('page')) return fail(422, 'Unprocessable Entity', { page: ['people are paged with page_info'] });
      const perPage = Math.min(int(req, 'per_page') ?? 20, 100);
      let rows = data.people;
      if (req.query.get('email')) rows = rows.filter((r) => r.email === req.query.get('email'));
      const info = req.query.get('page_info');
      const offset = info ? Number(Buffer.from(info, 'base64url').toString().replace(/^o/, '')) : 0;
      const out = { json: rows.slice(offset, offset + perPage) };
      if (offset + perPage < rows.length) {
        const q = new URLSearchParams({ per_page: String(perPage), page_info: Buffer.from(`o${offset + perPage}`).toString('base64url') });
        out.headers = { link: `<${ORIGIN}/v1/people.json?${q.toString()}>; rel="next"` };
      }
      return out;
    }
    return fail(404, 'Not Found');
  };

  return {
    key: KEY,
    handler,
    data: () => data,
    reset: build,
    // Three new responses, two changed (one created in 2024), a new person,
    // two new unsubscribes and a new bounce.
    advance: () => {
      const now = Date.now();
      const n = data.responses.length;
      for (let k = 0; k < 3; k += 1) data.responses.push(response(n + k, now - (3 - k) * HOUR, null));
      Object.assign(data.responses[7], { updated_at: unix(now - 30 * 60000), comment: 'Changed my mind', tags: ['changed'] });
      Object.assign(data.responses[601], { updated_at: unix(now - 20 * 60000), notes: [{ id: '9999', text: 'Called back', user_email: 'team@example.com', created_at: unix(now - 20 * 60000) }] });
      data.people.push(person(COUNTS.people, now - HOUR));
      data.unsubscribes.push({ person_id: '500400', email: 'person400@example.com', name: 'Person 400', unsubscribed_at: unix(now - 2 * HOUR) }, { person_id: '500401', email: 'person401@example.com', name: 'Person 401', unsubscribed_at: unix(now - HOUR) });
      data.bounces.push({ person_id: '500450', email: 'person450@example.com', name: 'Person 450', bounced_at: unix(now - HOUR) });
    },
  };
};

module.exports = { createDelightedApi, ORIGIN, KEY, T0 };
