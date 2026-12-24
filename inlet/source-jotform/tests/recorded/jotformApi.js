'use strict';
// Recorded Jotform API for the tests, written by hand in the shape of
// Jotform's own API documentation (api.jotform.com/docs); NOT captured from a
// real account. Every name, address and answer in it is made up.
//
// https://eu-api.jotform.com/v1 (an EU account), signed in with the APIKEY
// header. Answers are { responseCode, message, content, duration,
// limit-left } and lists add resultSet { offset, limit, count }. Lists take
// offset, limit (at most 1000), orderby (newest first) and filter, a JSON
// text like {"created_at:gt":"2025-03-04 09:15:00"}. Times are written
// without a zone, in US Eastern time. A form's questions come as an object
// keyed by question ID. A wrong key answers 401; one 429 on the way.

const { jotformLocal, jotformTime } = require('../../hooks');

const ORIGIN = 'https://eu-api.jotform.com';
const KEY = 'recorded-jotform-api-key-000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { forms: 30, submissions: 2400, reports: 12 };
const QUESTIONS = [
  ['control_head', 'Contact us', 'header'],
  ['control_fullname', 'Your name', 'name'],
  ['control_email', 'Email', 'email'],
  ['control_dropdown', 'Topic', 'topic'],
  ['control_textarea', 'Message', 'message'],
  ['control_button', 'Submit', 'submit'],
];

const local = (t) => jotformLocal(t, 'America/New_York');
const ok = (content, extra = {}) => ({ json: { responseCode: 200, message: 'success', content, duration: '12.34ms', 'limit-left': 9876, ...extra } });
const fail = (status, message) => ({ status, json: { responseCode: status, message, content: '', duration: '1ms' } });

const createJotformApi = () => {
  let calls = 0;
  // Submissions run up to 3 hours before this module was loaded.
  const NOW = Date.now();
  const formId = (k) => String(250000000000000 + k);
  const form = (k) => ({
    id: formId(k), username: 'acmeforms', title: `Form ${k}`, height: String(500 + k), status: k === 7 || k === 19 ? 'DELETED' : k % 9 === 0 ? 'DISABLED' : 'ENABLED',
    created_at: local(T0 - 200 * DAY + k * DAY), updated_at: k % 3 ? local(T0 + k * DAY) : null, last_submission: local(NOW - 3 * HOUR - k * MINUTE),
    new: String(k % 5), count: String(80), type: k % 2 ? 'CARD' : 'LEGACY', favorite: k % 4 === 0 ? '1' : '0', archived: '0', url: `https://form.jotform.com/${formId(k)}`,
  });
  const submission = (k, created) => {
    const f = k % COUNTS.forms;
    const answers = {};
    QUESTIONS.forEach(([type, text, name], i) => {
      if (type === 'control_head' || type === 'control_button') return;
      answers[String(i + 1)] = { name, order: String(i + 1), text, type, answer: name === 'name' ? { first: `Person`, last: String(k) } : name === 'email' ? `person${k}@example.com` : `${name} ${k}`, ...(name === 'name' ? { prettyFormat: `Person ${k}` } : {}) };
    });
    return { id: String(6000000000000000000n + BigInt(k)), form_id: formId(f), ip: `203.0.113.${k % 250}`, created_at: local(created), status: 'ACTIVE', new: k % 3 ? '0' : '1', flag: k % 17 === 0 ? '1' : '0', notes: k % 50 === 0 ? 'Called back' : '', updated_at: k % 10 === 0 ? local(created + 2 * DAY) : null, answers };
  };
  const report = (k) => ({ id: String(240000000000000 + k), form_id: formId(k % 6), title: `Report ${k}`, created_at: local(T0 + k * DAY), updated_at: local(T0 + k * DAY + HOUR), fields: 'ip,dt,1,2,3', list_type: ['excel', 'csv', 'grid', 'table'][k % 4], status: 'ENABLED', url: `https://www.jotform.com/report/${240000000000000 + k}`, isProtected: k % 5 === 0 });
  const span = NOW - 3 * HOUR - T0;
  const data = {
    user: { username: 'acmeforms', name: 'Acme Forms', email: 'forms@example.com', website: 'https://www.example.com', time_zone: 'Europe/Berlin', account_type: 'https://eu-api.jotform.com/system/plan/SILVER', status: 'ACTIVE', created_at: '2023-04-05 10:20:30', updated_at: '2025-11-02 08:00:00', company: 'Acme', industry: 'Software', language: 'en-US', avatarUrl: 'https://images.example.com/a.png' },
    forms: Array.from({ length: COUNTS.forms }, (_, k) => form(k)),
    // Older edits than the last 3 hours: an edit 2 days after creation, but
    // never after the newest submission.
    submissions: Array.from({ length: COUNTS.submissions }, (_, k) => submission(k, T0 + Math.floor((k * span) / (COUNTS.submissions - 1)))).map((s) => (s.updated_at && jotformTime(s.updated_at) > new Date(NOW - 3 * HOUR).toISOString() ? { ...s, updated_at: null } : s)),
    reports: Array.from({ length: COUNTS.reports }, (_, k) => report(k)),
  };

  const list = (rows, query) => {
    let out = rows.slice();
    const filter = query.get('filter');
    if (filter) {
      let f;
      try { f = JSON.parse(filter); } catch (e) { return fail(400, 'filter is not JSON'); }
      for (const [k, v] of Object.entries(f)) {
        const [field, op] = k.split(':');
        if (op !== 'gt') return fail(400, `unknown filter ${k}`);
        const at = jotformTime(v);
        out = out.filter((r) => r[field] && jotformTime(r[field]) > at);
      }
    }
    const order = query.get('orderby');
    if (order) out.sort((a, b) => String(b[order] ?? '').localeCompare(String(a[order] ?? '')) || (a.id < b.id ? 1 : -1));
    const limit = Number(query.get('limit') || 20);
    if (limit > 1000) return fail(400, 'limit is at most 1000');
    const offset = Number(query.get('offset') || 0);
    const page = out.slice(offset, offset + limit);
    return ok(page, { resultSet: { offset, limit, count: page.length } });
  };

  const handler = (req) => {
    calls += 1;
    const p = req.path.replace(/^\/v1/, '');
    if (req.headers.apikey !== KEY) return fail(401, `You're not authorized to use (${p}) `);
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { responseCode: 429, message: 'You reached your daily limit', content: '' } };
    if (p === '/user') return ok(data.user);
    if (p === '/user/forms') return list(data.forms, req.query);
    if (p === '/user/submissions') return list(data.submissions.filter((s) => !data.forms.find((f) => f.id === s.form_id && f.status === 'DELETED')), req.query);
    if (p === '/user/reports') return ok(data.reports);
    const m = /^\/form\/(\d+)\/questions$/.exec(p);
    if (m) {
      const f = data.forms.find((x) => x.id === m[1]);
      if (!f || f.status === 'DELETED') return fail(404, 'Form not found');
      const content = {};
      QUESTIONS.forEach(([type, text, name], i) => { content[String(i + 1)] = { qid: String(i + 1), name, order: String(i + 1), text, type, ...(type === 'control_head' || type === 'control_button' ? {} : { required: i < 3 ? 'Yes' : 'No' }), ...(type === 'control_dropdown' ? { options: 'Sales|Support|Other' } : {}) }; });
      return ok(content);
    }
    return fail(404, `Not found: ${p}`);
  };

  return {
    key: KEY,
    handler,
    data: () => data,
    // Four new submissions, three edited ones and a new report.
    advance: () => {
      const now = Date.now();
      for (let j = 0; j < 4; j += 1) data.submissions.push(submission(COUNTS.submissions + j, now - (4 - j) * 10 * MINUTE));
      for (const k of [3, 500, 1500]) data.submissions[k].updated_at = local(now - 20 * MINUTE);
      data.reports.push(report(COUNTS.reports));
    },
  };
};

module.exports = { createJotformApi, ORIGIN, KEY, COUNTS };
