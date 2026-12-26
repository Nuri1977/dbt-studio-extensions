'use strict';
// Recorded SurveySparrow REST API (v3) for the tests, written by hand in the
// shape of SurveySparrow's API documentation (developers.surveysparrow.com);
// NOT captured from a real account. Every name in it is made up.
//
// Bearer access token. Lists answer { data, has_next_page } and take page
// and limit (100 at most); /responses takes survey_id. Errors are
// { error: { message } }; one 429.

const ORIGIN = 'https://api.surveysparrow.com';
const TOKEN = 'ss_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createSurveySparrowApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const surveys = [{ id: 11, name: 'NPS Q4', survey_type: 'NPS', archived: false, survey_folder_id: 2, created_at: iso(T0), updated_at: iso(T0) }, { id: 12, name: 'Onboarding', survey_type: 'ClassicForm', archived: false, survey_folder_id: null, created_at: iso(T0), updated_at: iso(T0) }];
  const resp = { 11: [], 12: [] };
  const add = (sid, k) => resp[sid].push({ id: sid * 10000 + k, contact_id: k % 3 ? 500 + k : null, channel_id: 1, state: k % 7 ? 'COMPLETED' : 'PARTIAL', start_time: iso(T0 + k * HOUR), completed_time: k % 7 ? iso(T0 + k * HOUR + 60000) : null, answers: [{ question_id: 1, question: 'How likely are you to recommend us?', answer: k % 11 }], meta_data: { browser: 'Chrome', os: 'macOS' } });
  for (let k = 0; k < 230; k += 1) add(11, k);
  add(12, 0);
  const contacts = [{ id: 501, email: 'dana@mail.example', full_name: 'Dana Moss', mobile: null, phone: null, job_title: 'Designer', contact_type: 'Customer', active: true, created_at: iso(T0), updated_at: iso(T0) }];
  const page = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 10), 100);
    const p = Number(q.get('page') || 1);
    return { json: { data: rows.slice((p - 1) * limit, p * limit), has_next_page: p * limit < rows.length } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: { message: 'Invalid access token' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Too many requests' } } };
    if (req.path === '/v3/surveys') return page(surveys, req.query);
    if (req.path === '/v3/contacts') return page(contacts, req.query);
    if (req.path === '/v3/responses') {
      const rows = resp[req.query.get('survey_id')];
      return rows ? page(rows, req.query) : { status: 400, json: { error: { message: 'survey_id is required' } } };
    }
    return { status: 404, json: { error: { message: 'Not found' } } };
  };
  return { handler, advance: () => add(12, 1) };
};

module.exports = { createSurveySparrowApi, ORIGIN };
