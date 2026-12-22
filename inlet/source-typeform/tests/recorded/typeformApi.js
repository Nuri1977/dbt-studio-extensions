'use strict';
// Recorded Typeform API for the tests: two workspaces, 210 forms with their
// fields, and responses to five of them, in the shape of Typeform's Create
// and Responses API references, served the way the endpoints answer: a
// bearer token, page and page_size (at most 200) with page_count on lists,
// responses newest submitted first with page_size (at most 1000), since
// (inclusive, to the second) and before (a response token), errors as
// { code, description }, and one 429. Not captured from a real account.

const TOKEN = 'tfp_recorded-sample-token';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const RESPONSES = [2300, 140, 60, 10, 0];

const createTypeformApi = () => {
  let responses;
  let calls = 0;
  const forms = Array.from({ length: 210 }, (_, k) => ({ id: `F${String(k).padStart(7, '0')}`, type: k % 9 ? 'quiz' : 'score', title: `Form ${k}`, last_updated_at: iso(T0 + k * MIN), created_at: iso(T0 - 30 * 1440 * MIN), settings: { is_public: k % 10 !== 9, is_trial: false }, self: { href: `https://api.typeform.com/forms/F${String(k).padStart(7, '0')}` }, theme: { href: 'https://api.typeform.com/themes/qHWOQ7' }, workspace: { href: `https://api.typeform.com/workspaces/${k % 2 ? 'Wk2' : 'Wk1'}` }, _links: { display: `https://rosetta.typeform.com/to/F${String(k).padStart(7, '0')}`, responses: `https://api.typeform.com/forms/F${String(k).padStart(7, '0')}/responses` } }));
  const fields = (f) => [
    { id: `fa${f}`, title: 'How likely are you to recommend us?', ref: 'nps', type: 'opinion_scale', properties: { steps: 11, start_at_one: false }, validations: { required: true } },
    { id: `fb${f}`, title: 'What is your email?', ref: 'email', type: 'email', properties: {}, validations: { required: false } },
    { id: `fc${f}`, title: 'Anything else?', ref: 'notes', type: 'long_text', properties: {}, validations: { required: false } },
  ];
  const response = (f, k, at) => ({ landing_id: `l${f}x${k}`, token: `t${f}x${String(k).padStart(6, '0')}`, response_id: `t${f}x${String(k).padStart(6, '0')}`, response_type: 'completed', landed_at: iso(at - 3 * MIN), submitted_at: iso(at), metadata: { user_agent: 'Mozilla/5.0', platform: k % 3 ? 'other' : 'mobile', referer: `https://rosetta.typeform.com/to/${forms[f].id}`, network_id: 'n1', browser: k % 3 ? 'default' : 'touch' }, hidden: { source: k % 2 ? 'newsletter' : 'site' }, calculated: { score: k % 11 }, variables: [{ key: 'score', type: 'number', number: k % 11 }], answers: [{ field: { id: `fa${f}`, ref: 'nps', type: 'opinion_scale' }, type: 'number', number: k % 11 }, ...(k % 4 ? [] : [{ field: { id: `fb${f}`, ref: 'email', type: 'email' }, type: 'email', email: `person${k}@example.com` }])] });
  const build = () => {
    responses = RESPONSES.map((n, f) => Array.from({ length: n }, (_, k) => response(f, k, T0 + f * 7 * MIN + (k + 1) * 10 * MIN)));
  };
  build();
  const workspaces = [{ id: 'Wk1', name: 'My workspace', default: true, shared: false, account_id: 'ACC1', forms: { count: 105, href: 'https://api.typeform.com/forms?workspace_id=Wk1' }, self: { href: 'https://api.typeform.com/workspaces/Wk1' } }, { id: 'Wk2', name: 'Research', default: false, shared: true, account_id: 'ACC1', forms: { count: 105, href: 'https://api.typeform.com/forms?workspace_id=Wk2' }, self: { href: 'https://api.typeform.com/workspaces/Wk2' } }];

  const list = (req, rows) => {
    const size = Number(req.query.get('page_size') || 10);
    if (size > 200) return { status: 400, json: { code: 'VALIDATION_ERROR', description: 'page_size must be at most 200' } };
    const page = Number(req.query.get('page') || 1);
    return { json: { total_items: rows.length, page_count: Math.max(1, Math.ceil(rows.length / size)), items: rows.slice((page - 1) * size, page * size) } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { code: 'AUTHENTICATION_FAILED', description: 'Authentication credentials not found on the Request Headers' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 'TOO_MANY_REQUESTS', description: 'Too many requests' } };
    if (req.path === '/me') return { json: { alias: 'Rosetta', email: 'owner@example.com', language: 'en' } };
    if (req.path === '/workspaces') return list(req, workspaces);
    if (req.path === '/forms') return list(req, forms);
    let m = /^\/forms\/(F\d{7})$/.exec(req.path);
    let f = m ? forms.findIndex((x) => x.id === m[1]) : -1;
    if (m && f >= 0) return { json: { ...forms[f], fields: fields(f), hidden: ['source'] } };
    m = /^\/forms\/(F\d{7})\/responses$/.exec(req.path);
    f = m ? forms.findIndex((x) => x.id === m[1]) : -1;
    if (m && f >= 0) {
      const size = Number(req.query.get('page_size') || 25);
      if (size > 1000) return { status: 400, json: { code: 'VALIDATION_ERROR', description: 'page_size must be at most 1000' } };
      const since = req.query.get('since') ? Date.parse(`${req.query.get('since')}Z`) : -Infinity;
      const before = req.query.get('before');
      let rows = (responses[f] || []).filter((r) => Date.parse(r.submitted_at) >= since).slice().reverse();
      if (before) rows = rows.slice(rows.findIndex((r) => r.token === before) + 1);
      return { json: { total_items: rows.length, page_count: Math.ceil(rows.length / size), items: rows.slice(0, size) } };
    }
    return { status: 404, json: { code: 'FORM_NOT_FOUND', description: 'Non existing form with uid' } };
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // 6 new responses to the first form, 2 to the third.
    advance: () => {
      const now = Math.floor((Date.now() - 300000) / 1000) * 1000;
      for (let k = 0; k < 6; k += 1) responses[0].push(response(0, 3000 + k, now + k * 1000));
      for (let k = 0; k < 2; k += 1) responses[2].push(response(2, 3000 + k, now + 10000 + k * 1000));
    },
  };
};

module.exports = { createTypeformApi };
