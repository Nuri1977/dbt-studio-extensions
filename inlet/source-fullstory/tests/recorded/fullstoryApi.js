'use strict';
// Recorded FullStory Server API for the tests, written by hand from
// FullStory's own API reference (developer.fullstory.com), in the shape it
// documents. NOT captured from a real org: every record here is sample data
// made up for the tests.
//
// https://api.fullstory.com (api.eu1.fullstory.com in the EU), signed in with
// "Authorization: Basic <API key>" (the key itself, as FullStory documents);
// a wrong key is a 401. GET /segments/v1 (limit, pagination_token) answers
// { segments, next_pagination_token }; GET /v2/users (page_token, 25 a page)
// answers { results, total_records, next_page_token }; GET /sessions/v2
// (uid or email, limit) answers { sessions } with createdTime in Unix seconds.
// One 429 on the way.

const ORIGIN = 'https://api.fullstory.com';
const KEY = 'na1.recordedfullstorykey000000000000001';
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();

const createFullstoryApi = () => {
  let data;
  let calls = 0;
  const user = (k) => ({ id: String(4800000000 + k), uid: k % 3 ? `cust-${k}` : '', display_name: k % 3 ? `Customer ${k}` : '', email: k % 3 ? `cust${k}@example.com` : '', is_being_deleted: false, properties: k % 3 ? { plan: k % 2 ? 'pro' : 'free' } : {}, app_url: `https://app.fullstory.com/ui/o-1ABC-na1/people/${4800000000 + k}` });
  const session = (k, j, t = T0 + k * DAY + j * 3600000) => ({ userId: String(4800000000 + k), sessionId: `${5000000000000 + k * 100 + j}`, createdTime: Math.floor(t / 1000), fsUrl: `https://app.fullstory.com/ui/o-1ABC-na1/session/${4800000000 + k}:${5000000000000 + k * 100 + j}` });
  const build = () => {
    data = {
      segments: Array.from({ length: 130 }, (_, k) => ({ id: `seg${k}`, name: k < 4 ? ['Everyone', 'Rage clicks', 'Error clicks', 'Mobile'][k] : `Segment ${k}`, creator: k < 4 ? 'FullStory' : `member${k % 5}@example.com`, created: iso(T0 - (200 - k) * DAY), url: `https://app.fullstory.com/ui/o-1ABC-na1/segments/seg${k}` })),
      users: Array.from({ length: 70 }, (_, k) => user(k)),
      sessions: {},
    };
    for (let k = 0; k < 70; k += 1) if (k % 3) data.sessions[`cust-${k}`] = Array.from({ length: (k % 4) + 1 }, (_, j) => session(k, j));
  };
  build();

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${KEY}`) return { status: 401, json: { code: 'unauthorized', message: 'Unauthorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 'rate_limited', message: 'Too many requests' } };
    const p = req.path.replace(/\/+$/, '');
    if (p === '/segments/v1') {
      const limit = Number(req.query.get('limit') ?? 20);
      if (!(limit >= 1 && limit <= 100)) return { status: 400, json: { message: 'limit must be 1 to 100' } };
      const offset = Number(req.query.get('pagination_token') || 0);
      const more = offset + limit < data.segments.length;
      return { json: { segments: data.segments.slice(offset, offset + limit), next_pagination_token: more ? String(offset + limit) : '' } };
    }
    if (p === '/v2/users') {
      const offset = Number(req.query.get('page_token') || 0);
      const more = offset + 25 < data.users.length;
      return { json: { results: data.users.slice(offset, offset + 25), total_records: String(data.users.length), next_page_token: more ? String(offset + 25) : undefined } };
    }
    if (p === '/sessions/v2') {
      const uid = req.query.get('uid');
      if (!uid && !req.query.get('email')) return { status: 400, json: { message: 'uid or email is required' } };
      const limit = Number(req.query.get('limit') ?? 20);
      return { json: { sessions: (data.sessions[uid] || []).slice().sort((a, b) => b.createdTime - a.createdTime).slice(0, limit) } };
    }
    return { status: 404, json: { message: 'Not found' } };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    data: () => data,
    // A new identified user with three sessions, a new session for cust-1 and
    // a new segment.
    advance: () => {
      data.users.push(user(70));
      data.sessions['cust-70'] = Array.from({ length: 3 }, (_, j) => session(70, j, Date.now() - (3 - j) * 60000));
      data.sessions['cust-1'].push(session(1, 9, Date.now() - 30000));
      data.segments.push({ ...data.segments[10], id: 'seg130', name: 'Checkout errors' });
    },
  };
};

module.exports = { createFullstoryApi, ORIGIN };
