'use strict';
// Recorded Survicate Data Export API (v2) for the tests, written by hand in
// the shape of Survicate's reference (developers.survicate.com/data-export);
// NOT captured from a real workspace. Every name in it is made up.
//
// Authorization: Basic {key} (the key as given, not base64 of a pair). Lists
// answer { data, pagination_data: { has_more, next_url } }, next_url relative
// to https://data-api.survicate.com/v2. Responses run newest first; start is
// the newer bound and end the older one, both inclusive, as ISO times with
// microseconds. Errors are { error: { message } }; one 429.

const ORIGIN = 'https://data-api.survicate.com';
const KEY = 'survicate_recorded_key';
const HOUR = 3600000;
const micro = (t) => new Date(t).toISOString().replace(/\.(\d{3})Z$/, '.$1000Z');

const createSurvicateApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const surveys = [
    { id: 'a1b2c3d4e5f60718', type: 'WidgetSurvey', name: 'Post-purchase feedback', created_at: micro(T0 - 5 * 24 * HOUR), enabled: true, responses: 0, launch: { start_at: micro(T0), end_at: null, responses_limit: 1400 } },
    { id: 'f0e1d2c3b4a59687', type: 'PageSurvey', name: 'NPS', created_at: micro(T0 - 10 * 24 * HOUR), enabled: false, responses: 0, launch: { start_at: null, end_at: null, responses_limit: null } },
  ];
  const questions = { a1b2c3d4e5f60718: [{ id: 372624, type: 'single', question: 'How did you hear of us?', introduction: '', answer_choices: [{ id: 1, content: 'Search' }] }, { id: 372626, type: 'form', question: 'Contact', introduction: 'Optional.', fields: [{ type: 'email', label: 'Email address' }] }], f0e1d2c3b4a59687: [{ id: 400001, type: 'nps', question: 'How likely are you to recommend us?', introduction: '' }] };
  const responses = { a1b2c3d4e5f60718: [], f0e1d2c3b4a59687: [] };
  const add = (s, k, t) => responses[s].unshift({ uuid: `${s.slice(0, 4)}-r-${k}`, collected_at: micro(t), url: 'https://shop.example/thanks', device_type: 'Desktop', operating_system: 'macOS', platform: 'MacIntel', language: 'en', answers: [{ question_id: 372624, question_type: 'single', answer: { id: 1, content: 'Search', comment: null, insight: null } }], respondent: { uuid: `resp-${k % 20}`, attributes: [] }, attributes: [] });
  for (let k = 0; k < 150; k += 1) add('a1b2c3d4e5f60718', k, T0 + k * HOUR);
  for (let k = 0; k < 10; k += 1) add('f0e1d2c3b4a59687', k, T0 + k * 3 * HOUR);
  const page = (path, rows, q) => {
    const per = Math.min(Number(q.get('items_per_page') || 10), 100);
    const at = Number(q.get('offset') || 0);
    const more = at + per < rows.length;
    const keep = [...q.entries()].filter(([k]) => k !== 'offset').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return { json: { data: rows.slice(at, at + per), pagination_data: { has_more: more, next_url: more ? `${path}?${keep}&offset=${at + per}` : null } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${KEY}`) return { status: 401, json: { error: { message: 'Invalid API key' } } };
    if (!req.path.startsWith('/v2/')) return { status: 404, json: { error: { message: 'Not found' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Too Many Requests' } } };
    const path = req.path.slice(3);
    const q = req.query;
    if (path === '/surveys') return page(path, surveys, q);
    const m = /^\/surveys\/([^/]+)\/(questions|responses)$/.exec(path);
    if (!m || !questions[m[1]]) return { status: 404, json: { error: { message: 'Survey not found' } } };
    if (m[2] === 'questions') return page(path, questions[m[1]], q);
    const newer = q.get('start') ? Date.parse(q.get('start')) : Infinity;
    const older = q.get('end') ? Date.parse(q.get('end')) : -Infinity;
    if (!/\.\d{6}Z$/.test(q.get('end') || '.000000Z')) return { status: 400, json: { error: { message: 'end must have microseconds' } } };
    return page(path, responses[m[1]].filter((r) => Date.parse(r.collected_at) <= newer && Date.parse(r.collected_at) >= older), q);
  };
  return { key: KEY, handler, advance: () => add('a1b2c3d4e5f60718', 150, Date.now() - 1000) };
};

module.exports = { createSurvicateApi, ORIGIN };
