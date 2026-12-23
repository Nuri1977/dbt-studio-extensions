'use strict';
// Recorded SurveyMonkey API v3 for the tests, written by hand in the shape of
// SurveyMonkey's API reference (api.surveymonkey.com/v3/docs). NOT captured
// from a real account: every record here is made-up sample data.
//
// https://api.surveymonkey.com/v3, the app's access token as a Bearer token.
// Lists answer { data: [...], per_page, page, total, links: { self, next,
// prev, first, last } }; links.next is the whole address of the next page and
// is left out on the last page. page from 1, per_page up to 1000 (100 for
// responses/bulk). Errors as { error: { id, name, docs, message,
// http_status_code } } with SurveyMonkey's error ids (1003 bad parameters,
// 1011 invalid token, 1014 missing scope, 1020 not found, 1040 rate limit).
//   GET /users/me
//   GET /survey_folders
//   GET /surveys        include (extra fields such as response_count and
//                       date_modified; without it only id, title, nickname,
//                       href), sort_by title|date_modified|num_responses,
//                       sort_order ASC|DESC, start_modified_at
//   GET /surveys/{id}/details     the survey with its pages and questions
//   GET /surveys/{id}/collectors  include type,status,response_count,...
//   GET /surveys/{id}/responses/bulk   start_modified_at (strictly after,
//                       YYYY-MM-DDTHH:MM:SS with no offset, UTC),
//                       sort_by date_modified, sort_order ASC|DESC
//   GET /contact_lists, GET /contacts
// The shapes of /details, /collectors, /responses/bulk, /survey_folders and
// the contacts lists follow SurveyMonkey's reference as far as it could be
// read; see the source's README.

const TOKEN = 'recorded-surveymonkey-token';
const BASE = 'https://api.surveymonkey.com/v3';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// Times the way SurveyMonkey writes them: seconds and +00:00.
const smTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00');
const fail = (status, id, name, message) => ({ status, json: { error: { id: String(id), name, docs: `https://developer.surveymonkey.com/api/v3/#error-codes#${id}`, message, http_status_code: status } } });
const badParam = (message) => fail(400, 1003, 'Bad Request', message);
const notFound = () => fail(404, 1020, 'Resource Not Found', 'Error retrieving the requested resource.');
const SURVEY_INCLUDES = ['response_count', 'date_created', 'date_modified', 'language', 'question_count', 'analyze_url', 'preview', 'collect_stats', 'shared_with', 'shared_by', 'owned'];
const COLLECTOR_INCLUDES = ['type', 'status', 'response_count', 'date_created', 'date_modified', 'url'];

const createSurveyMonkeyApi = () => {
  let data;
  let calls = 0;
  let limited = 0;

  const surveyId = (k) => String(400000000 + k);
  const questionsOf = (k) => {
    const pages = 2 + (k % 2);
    return Array.from({ length: pages }, (_, p) => ({
      id: String(50000000 + k * 100 + p),
      title: p === 0 ? 'About you' : `Section ${p + 1}`,
      description: '',
      position: p + 1,
      question_count: 3,
      href: `${BASE}/surveys/${surveyId(k)}/pages/${50000000 + k * 100 + p}`,
      questions: Array.from({ length: 3 }, (_, q) => {
        const id = String(600000000 + k * 1000 + p * 10 + q);
        const family = ['single_choice', 'matrix', 'open_ended'][q];
        return {
          id,
          position: q + 1,
          visible: true,
          family,
          subtype: { single_choice: 'vertical', matrix: 'rating', open_ended: 'essay' }[family],
          layout: null,
          sorting: null,
          required: q === 0 ? { text: 'This question requires an answer.', type: 'all', amount: '0' } : null,
          validation: null,
          forced_ranking: false,
          headings: [{ heading: `Question ${p + 1}.${q + 1} of survey ${k}` }],
          href: `${BASE}/surveys/${surveyId(k)}/pages/${50000000 + k * 100 + p}/questions/${id}`,
          answers: family === 'open_ended' ? undefined : family === 'matrix'
            ? { rows: [{ id: `${id}1`, visible: true, text: 'Speed', position: 1 }], choices: [1, 2, 3, 4, 5].map((c) => ({ id: `${id}${c}0`, visible: true, text: String(c), position: c, weight: c })) }
            : { choices: ['Yes', 'No', 'Maybe'].map((text, c) => ({ id: `${id}${c + 1}`, visible: true, text, position: c + 1 })) },
        };
      }),
    }));
  };

  const survey = (k, createdMs, modifiedMs) => ({
    id: surveyId(k),
    title: k === 0 ? 'Customer satisfaction' : `Survey ${k}`,
    nickname: k % 3 ? '' : `cs-${k}`,
    href: `${BASE}/surveys/${surveyId(k)}`,
    language: k % 4 === 3 ? 'de' : 'en',
    date_created: smTime(createdMs),
    date_modified: smTime(modifiedMs),
    analyze_url: `https://www.surveymonkey.com/analyze/${surveyId(k)}`,
    preview: `https://www.surveymonkey.com/r/Preview/?sm=${surveyId(k)}`,
    folder_id: String(k % 3 + 1),
    category: 'customer_feedback',
    buttons_text: { next_button: 'Next', prev_button: 'Prev', done_button: 'Done', exit_button: '' },
    is_owner: true,
    footer: true,
    custom_variables: {},
    pages: questionsOf(k),
  });

  const collector = (survey, c, createdMs) => ({
    id: String(300000000 + Number(survey.id.slice(-3)) * 10 + c),
    name: c === 0 ? 'Web Link 1' : `Email Invitation ${c}`,
    href: `${BASE}/collectors/${300000000 + Number(survey.id.slice(-3)) * 10 + c}`,
    type: c === 0 ? 'weblink' : 'email',
    status: c === 0 ? 'open' : 'closed',
    response_count: 0,
    date_created: smTime(createdMs),
    date_modified: smTime(createdMs + HOUR),
    url: c === 0 ? `https://www.surveymonkey.com/r/RC${survey.id.slice(-3)}` : undefined,
  });

  const response = (s, i, createdMs, extra = {}) => {
    const collectorId = s.collectors[i % s.collectors.length].id;
    const partial = i % 10 === 9;
    const firstPage = s.pages[0];
    return {
      id: String(11000000000 + Number(s.id.slice(-3)) * 10000 + i),
      recipient_id: s.collectors[i % s.collectors.length].type === 'email' ? String(7000000 + i) : '',
      collection_mode: 'default',
      response_status: partial ? 'partial' : 'completed',
      custom_value: '',
      first_name: '',
      last_name: '',
      email_address: s.collectors[i % s.collectors.length].type === 'email' ? `respondent${i}@example.org` : '',
      ip_address: `198.51.100.${i % 250}`,
      logic_path: {},
      metadata: { contact: {} },
      page_path: [],
      collector_id: collectorId,
      survey_id: s.id,
      custom_variables: i % 4 === 0 ? { source: 'newsletter' } : {},
      edit_url: `https://www.surveymonkey.com/r/?sm=edit${i}`,
      analyze_url: `https://www.surveymonkey.com/analyze/browse/${s.id}?respondent_id=${i}`,
      total_time: 60 + (i % 5) * 30,
      date_created: smTime(createdMs),
      date_modified: smTime(createdMs + 5 * MIN + (i % 3) * MIN),
      href: `${BASE}/surveys/${s.id}/responses/${11000000000 + Number(s.id.slice(-3)) * 10000 + i}`,
      pages: [{ id: firstPage.id, questions: [{ id: firstPage.questions[0].id, answers: [{ choice_id: firstPage.questions[0].answers.choices[i % 3].id }] }, { id: firstPage.questions[2].id, answers: [{ text: `Answer ${i}` }] }] }],
      ...extra,
    };
  };

  const build = () => {
    const surveys = [];
    for (let k = 0; k < 12; k += 1) {
      const s = survey(k, T0 - (60 - k) * DAY, T0 - (30 - k) * DAY);
      s.collectors = [collector(s, 0, T0 - (59 - k) * DAY)];
      if (k % 3 === 0) s.collectors.push(collector(s, 1, T0 - (58 - k) * DAY));
      // Surveys 4 and 9 have no responses yet; the others 20 + 10k, and
      // survey 0 also 20 last changed in 2024, before the start date.
      s.responses = [];
      if (k !== 4 && k !== 9) {
        if (k === 0) for (let i = 0; i < 20; i += 1) s.responses.push(response(s, 1000 + i, Date.parse('2024-11-01T08:00:00Z') + i * DAY));
        for (let i = 0; i < 20 + 10 * k; i += 1) s.responses.push(response(s, i, T0 + k * 3 * HOUR + i * 11 * HOUR));
      }
      surveys.push(s);
    }
    data = {
      surveys,
      folders: [1, 2, 3].map((f) => ({ id: String(f), title: ['Customers', 'Employees', 'Events'][f - 1], num_surveys: 4, href: `${BASE}/survey_folders/${f}` })),
      contactLists: [1, 2, 3, 4].map((l) => ({ id: String(900 + l), name: ['Newsletter', 'Customers', 'Beta testers', 'Event guests'][l - 1], href: `${BASE}/contact_lists/${900 + l}` })),
      contacts: Array.from({ length: 1250 }, (_, c) => ({ id: String(800000000 + c), first_name: `First${c}`, last_name: `Last${c}`, email: `contact${c}@example.org`, href: `${BASE}/contacts/${800000000 + c}` })),
    };
  };
  build();

  const page = (req, rows, max = 1000) => {
    const perPage = Number(req.query.get('per_page') || 50);
    const pageNo = Number(req.query.get('page') || 1);
    if (!(Number.isInteger(perPage) && perPage >= 1 && perPage <= max)) return badParam(`Invalid URL parameters: per_page must be between 1 and ${max}.`);
    if (!(Number.isInteger(pageNo) && pageNo >= 1)) return badParam('Invalid URL parameters: page must be 1 or more.');
    const link = (n) => {
      const q = new URLSearchParams(req.query);
      q.set('page', String(n));
      q.set('per_page', String(perPage));
      return `${BASE}${req.path.replace(/^\/v3/, '')}?${q}`;
    };
    const last = Math.max(1, Math.ceil(rows.length / perPage));
    const links = { self: link(pageNo), first: link(1), last: link(last) };
    if (pageNo < last) links.next = link(pageNo + 1);
    if (pageNo > 1) links.prev = link(pageNo - 1);
    return { json: { data: rows.slice((pageNo - 1) * perPage, pageNo * perPage), per_page: perPage, page: pageNo, total: rows.length, links } };
  };

  const includes = (req, allowed) => {
    const raw = req.query.get('include');
    const list = raw ? raw.split(',') : [];
    return list.every((x) => allowed.includes(x)) ? list : null;
  };
  // A YYYY-MM-DDTHH:MM:SS time with no offset, read as UTC.
  const noOffset = (req, name) => {
    const v = req.query.get(name);
    if (v === null) return { ok: true, value: null };
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(v) ? { ok: true, value: Date.parse(`${v}Z`) } : { ok: false };
  };
  const ordered = (req, rows, fields, fallback) => {
    const by = req.query.get('sort_by') || fallback;
    const order = req.query.get('sort_order') || 'DESC';
    if (!fields[by] || !['ASC', 'DESC'].includes(order)) return null;
    const out = [...rows].sort((a, b) => (fields[by](a) < fields[by](b) ? -1 : fields[by](a) > fields[by](b) ? 1 : 0));
    return order === 'DESC' ? out.reverse() : out;
  };

  const handler = (req) => {
    if (!/^bearer recorded-surveymonkey-token$/i.test(req.headers.authorization || '')) return fail(401, 1011, 'Authorization Error', 'The authorization token provided was invalid.');
    calls += 1;
    if (calls === 6) {
      limited += 1;
      return { status: 429, headers: { 'x-ratelimit-app-global-minute-limit': '120', 'x-ratelimit-app-global-minute-remaining': '0', 'x-ratelimit-app-global-minute-reset': '1' }, ...fail(429, 1040, 'Rate Limit Reached', 'Too many requests were made, try again later.') };
    }
    if (req.method !== 'GET') return fail(405, 1061, 'Method Not Allowed', 'The HTTP method is not allowed for this resource.');
    const p = req.path.replace(/^\/v3/, '');
    if (p === '/users/me') {
      return { json: { id: '123456789', username: 'rosetta-research', first_name: 'Rosetta', last_name: 'Research', email: 'research@example.com', email_verified: true, account_type: 'enterprise', language: 'en', date_created: smTime(T0 - 700 * DAY), date_last_login: smTime(T0 + 30 * DAY), scopes: { granted: ['users_read', 'surveys_read', 'collectors_read', 'responses_read', 'responses_read_detail', 'contacts_read'], available: [] }, sso_connections: [], href: `${BASE}/users/123456789` } };
    }
    if (p === '/survey_folders') return page(req, data.folders);
    if (p === '/contact_lists') return page(req, data.contactLists);
    if (p === '/contacts') return page(req, data.contacts);
    if (p === '/surveys') {
      const inc = includes(req, SURVEY_INCLUDES);
      if (!inc) return badParam('Invalid URL parameters: include has an unknown value.');
      const after = noOffset(req, 'start_modified_at');
      if (!after.ok) return badParam('Invalid URL parameters: start_modified_at must be YYYY-MM-DDTHH:MM:SS.');
      let rows = data.surveys.filter((s) => after.value === null || Date.parse(s.date_modified) > after.value);
      rows = ordered(req, rows, { title: (s) => s.title, date_modified: (s) => s.date_modified, num_responses: (s) => s.responses.length }, 'date_modified');
      if (!rows) return badParam('Invalid URL parameters: sort_by or sort_order is not valid.');
      const shaped = rows.map((s) => ({
        id: s.id,
        title: s.title,
        nickname: s.nickname,
        href: s.href,
        ...(inc.includes('response_count') ? { response_count: s.responses.length } : {}),
        ...(inc.includes('date_created') ? { date_created: s.date_created } : {}),
        ...(inc.includes('date_modified') ? { date_modified: s.date_modified } : {}),
        ...(inc.includes('language') ? { language: s.language } : {}),
        ...(inc.includes('question_count') ? { question_count: s.pages.reduce((a, pg) => a + pg.questions.length, 0) } : {}),
        ...(inc.includes('analyze_url') ? { analyze_url: s.analyze_url } : {}),
        ...(inc.includes('preview') ? { preview: s.preview } : {}),
      }));
      return page(req, shaped);
    }
    const m = /^\/surveys\/(\d+)\/(details|collectors|responses\/bulk)$/.exec(p);
    if (!m) return notFound();
    const s = data.surveys.find((x) => x.id === m[1]);
    if (!s) return notFound();
    if (m[2] === 'details') {
      const { collectors, responses, ...rest } = s;
      return { json: { ...rest, question_count: s.pages.reduce((a, pg) => a + pg.questions.length, 0), page_count: s.pages.length, response_count: responses.length, collectors: undefined } };
    }
    if (m[2] === 'collectors') {
      const inc = includes(req, COLLECTOR_INCLUDES);
      if (!inc) return badParam('Invalid URL parameters: include has an unknown value.');
      const rows = s.collectors.map((c) => {
        const full = { ...c, response_count: s.responses.filter((r) => r.collector_id === c.id).length };
        return Object.fromEntries(Object.entries(full).filter(([k]) => ['id', 'name', 'href'].includes(k) || inc.includes(k)));
      });
      return page(req, rows);
    }
    const after = noOffset(req, 'start_modified_at');
    if (!after.ok) return badParam('Invalid URL parameters: start_modified_at must be YYYY-MM-DDTHH:MM:SS.');
    let rows = s.responses.filter((r) => after.value === null || Date.parse(r.date_modified) > after.value);
    rows = ordered(req, rows, { date_modified: (r) => r.date_modified }, 'date_modified');
    if (!rows) return badParam('Invalid URL parameters: sort_by or sort_order is not valid.');
    return page(req, rows, 100);
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    surveyId,
    // How many 429 answers were sent.
    limited: () => limited,
    // Five new responses to survey 3 and two partial responses of survey 5
    // finished; a new survey (six questions, one collector, four responses);
    // a new email collector on survey 2; three new contacts.
    advance: () => {
      const now = Date.now();
      const s3 = data.surveys[3];
      for (let i = 0; i < 5; i += 1) s3.responses.push(response(s3, 500 + i, now - (60 - i * 5) * MIN));
      const s5 = data.surveys[5];
      for (const id of [s5.responses[9].id, s5.responses[19].id]) Object.assign(s5.responses.find((r) => r.id === id), { response_status: 'completed', date_modified: smTime(now - 20 * MIN), total_time: 400 });
      const fresh = survey(12, now - 2 * HOUR, now - HOUR);
      fresh.collectors = [collector(fresh, 0, now - 2 * HOUR)];
      fresh.responses = Array.from({ length: 4 }, (_, i) => response(fresh, i, now - (50 - i * 10) * MIN));
      data.surveys.push(fresh);
      data.surveys[2].collectors.push(collector(data.surveys[2], 2, now - 3 * HOUR));
      for (let c = 0; c < 3; c += 1) data.contacts.push({ id: String(800001250 + c), first_name: `New${c}`, last_name: 'Contact', email: `new${c}@example.org`, href: `${BASE}/contacts/${800001250 + c}` });
    },
  };
};

module.exports = { createSurveyMonkeyApi, BASE };
