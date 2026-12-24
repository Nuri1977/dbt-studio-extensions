'use strict';
// Recorded Hotjar API (v1) for the tests, written by hand from Hotjar's own
// API reference (help.hotjar.com, API reference), in the shape it documents.
// NOT captured from a real site: every record here is sample data made up for
// the tests.
//
// POST https://api.hotjar.io/v1/oauth/token (form: grant_type
// client_credentials, client_id, client_secret) gives { access_token,
// token_type: 'Bearer', expires_in }; a wrong client is a 401
// { error: 'invalid_client' }. GET /sites/:site_id/surveys and
// GET /sites/:site_id/surveys/:survey_id/responses take limit (at most 100)
// and cursor and answer { results, next_cursor } (responses newest first).
// An unknown site is a 404. One 429 on the way.

const ORIGIN = 'https://api.hotjar.io';
const CLIENT_ID = 'recordedhotjarclient0001';
const CLIENT_SECRET = 'recordedhotjarsecret00000000000000000001';
const SITE = 3210987;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();
const COUNTS = [40, 50, 60, 70, 80, 130];

const createHotjarApi = () => {
  let data;
  let calls = 0;
  let tokens = 0;
  const survey = (s) => ({ id: 880000 + s, name: `Exit survey ${s}`, type: ['popover', 'button', 'full_screen', 'external_link', 'popover', 'bubble'][s % 6], url: `https://surveys.hotjar.com/${880000 + s}`, is_enabled: s !== 4, created_time: iso(T0 - (90 - s) * DAY), questions: [{ id: `q${s}a`, type: 'net_promoter_score', text: 'How likely are you to recommend us?' }, { id: `q${s}b`, type: 'long_text', text: 'What could we do better?' }] });
  // Response j of survey s: answers of all surveys interleave an hour apart
  // from 3 days before the start date, so 12 of each survey's are older.
  const response = (s, j, t = T0 - 3 * DAY + (j * 6 + s) * HOUR) => ({
    id: `r-${s}-${j}`,
    created_time: iso(t),
    is_complete: j % 7 !== 0,
    hotjar_user_id: `hj-${(s * 1000 + j) % 500}`,
    user_id: j % 3 ? `cust-${j}` : null,
    country: ['MK', 'DE', 'US'][j % 3],
    device: j % 2 ? 'desktop' : 'mobile',
    browser: 'Chrome',
    os: j % 2 ? 'Windows' : 'Android',
    response_url: 'https://shop.example.com/checkout',
    recording_url: j % 5 ? null : `https://insights.hotjar.com/r?site=${SITE}&recording=${s}${j}`,
    tags: j % 4 ? [] : [{ name: 'pricing' }],
    answers: [{ question_id: `q${s}a`, answer: String(j % 11) }, { question_id: `q${s}b`, answer: j % 2 ? 'Faster checkout' : '', comment: null }],
  });
  const build = () => {
    data = { surveys: COUNTS.map((_, s) => survey(s)), responses: {} };
    COUNTS.forEach((n, s) => { data.responses[880000 + s] = Array.from({ length: n }, (_, j) => response(s, j)); });
  };
  build();

  const paged = (req, rows) => {
    const limit = Number(req.query.get('limit') ?? 100);
    if (!(limit >= 1 && limit <= 100)) return { status: 400, json: { message: 'limit must be between 1 and 100' } };
    const offset = Number(req.query.get('cursor') || 0);
    return { json: { results: rows.slice(offset, offset + limit), next_cursor: offset + limit < rows.length ? String(offset + limit) : null } };
  };

  const handler = (req) => {
    const p = req.path.replace(/\/+$/, '');
    if (p === '/v1/oauth/token') {
      const b = req.body || {};
      if (req.method !== 'POST' || b.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type' } };
      if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
      tokens += 1;
      return { json: { access_token: `recorded-access-token-${tokens}`, token_type: 'Bearer', expires_in: 3600 } };
    }
    if (!/^Bearer recorded-access-token-\d+$/.test(req.headers.authorization || '')) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const m = /^\/v1\/sites\/(\d+)\/surveys(?:\/(\d+)\/responses)?$/.exec(p);
    if (!m) return { status: 404, json: { message: 'Not found' } };
    if (Number(m[1]) !== SITE) return { status: 404, json: { message: 'Site not found' } };
    if (!m[2]) return paged(req, data.surveys.map((s) => (req.query.get('with_questions') === 'true' ? s : { ...s, questions: undefined })));
    const rows = data.responses[Number(m[2])];
    if (!rows) return { status: 404, json: { message: 'Survey not found' } };
    return paged(req, rows.slice().sort((a, b) => b.created_time.localeCompare(a.created_time)));
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    siteId: SITE,
    origin: ORIGIN,
    handler,
    tokens: () => tokens,
    data: () => data,
    // Two new responses to survey 0, one to survey 3, and a new survey with
    // two responses.
    advance: () => {
      const now = Date.now();
      data.responses[880000].push(response(0, 40, now - 5 * 60000), response(0, 41, now - 4 * 60000));
      data.responses[880003].push(response(3, 70, now - 3 * 60000));
      data.surveys.push(survey(6));
      data.responses[880006] = [response(6, 0, now - 2 * 60000), response(6, 1, now - 60000)];
    },
  };
};

module.exports = { createHotjarApi, ORIGIN };
