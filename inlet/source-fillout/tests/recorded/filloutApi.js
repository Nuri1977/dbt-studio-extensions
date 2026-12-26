'use strict';
// Recorded Fillout REST API (v1) for the tests, written by hand in the shape
// of Fillout's API documentation (fillout.com/help/fillout-rest-api); NOT
// captured from a real account. Every name in it is made up.
//
// Bearer API key. /forms answers a bare list of { name, formId }.
// /forms/{formId}/submissions answers { responses, totalResponses, pageCount }
// and takes limit (150 at most), offset, sort and afterDate. Errors are
// { statusCode, error, message }; one 429.

const ORIGIN = 'https://api.fillout.com';
const KEY = 'fillout_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createFilloutApi = () => {
  let calls = 0;
  let now = Date.now();
  const T0 = now - 30 * 24 * HOUR;
  const forms = [{ name: 'Feedback', formId: 'fb1x' }, { name: 'Sign up', formId: 'su2y' }];
  const subs = { fb1x: [], su2y: [] };
  const add = (fid, k, at) => subs[fid].push({ submissionId: `${fid}-${k}`, submissionTime: iso(at ?? T0 + k * HOUR), lastUpdatedAt: iso(at ?? T0 + k * HOUR), questions: [{ id: 'q1', name: 'Your email', type: 'EmailInput', value: `person${k}@mail.example` }, { id: 'q2', name: 'Score', type: 'OpinionScale', value: k % 10 }], calculations: [], urlParameters: [{ id: 'ref', name: 'ref', value: k % 2 ? 'ad' : 'site' }], quiz: {}, documents: [], scheduling: [], payments: [] });
  for (let k = 0; k < 320; k += 1) add('fb1x', k);
  add('su2y', 0);
  const list = (rows, q) => {
    const after = q.get('afterDate') ? Date.parse(q.get('afterDate')) : null;
    let out = after == null ? rows : rows.filter((r) => Date.parse(r.submissionTime) > after);
    out = [...out].sort((a, b) => (q.get('sort') === 'desc' ? -1 : 1) * a.submissionTime.localeCompare(b.submissionTime));
    const limit = Math.min(Number(q.get('limit') || 50), 150);
    const offset = Number(q.get('offset') || 0);
    return { json: { responses: out.slice(offset, offset + limit), totalResponses: out.length, pageCount: Math.ceil(out.length / limit) } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { statusCode: 401, error: 'Unauthorized', message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { statusCode: 429, error: 'Too Many Requests', message: 'Rate limit exceeded' } };
    if (req.path === '/v1/api/forms') return { json: forms };
    const m = req.path.match(/^\/v1\/api\/forms\/([^/]+)\/submissions$/);
    if (m && subs[m[1]]) return list(subs[m[1]], req.query);
    return { status: 404, json: { statusCode: 404, error: 'Not Found', message: 'Form not found' } };
  };
  const advance = () => { now += HOUR; add('fb1x', 320, now); add('su2y', 1, now); };
  return { handler, advance };
};

module.exports = { createFilloutApi, ORIGIN };
