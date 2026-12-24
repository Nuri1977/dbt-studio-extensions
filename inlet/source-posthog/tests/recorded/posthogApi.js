'use strict';
// Recorded PostHog API for the tests, written by hand from PostHog's own API
// docs (posthog.com/docs/api, the queries page and the endpoint references),
// in the shape they document. NOT captured from a real project: every record
// here is sample data made up for the tests.
//
// https://eu.posthog.com (EU Cloud), signed in with Authorization: Bearer
// <personal API key>; a wrong key answers 401 { type, code, detail, attr },
// an unknown project 404. REST lists under /api/projects/:project_id/
// (persons, cohorts, feature_flags, insights, dashboards, annotations,
// experiments, surveys, actions, event_definitions) answer { count, next,
// previous, results } and page by limit and offset, with next an absolute
// link. Events through POST /api/projects/:project_id/query/ with
// { query: { kind: "HogQLQuery", query } }: the answer has columns, types,
// results (one list of values per row), hasMore and limit; this recorded API
// understands the queries the connector sends (timestamp bounds with
// toDateTime(seconds), event IN (...), ORDER BY timestamp, LIMIT n) and
// refuses OFFSET, as PostHog does for personal API keys. One 429
// (throttled) on the way, with Retry-After.

const ORIGIN = 'https://eu.posthog.com';
const API_KEY = 'phx_recorded_sample_key_not_a_real_one_0000';
const PROJECT_ID = 4242;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const COUNTS = { persons: 450, cohorts: 12, feature_flags: 140, insights: 230, dashboards: 25, annotations: 60, experiments: 8, surveys: 6, actions: 30, event_definitions: 45 };
const EVENT_NAMES = ['$pageview', '$autocapture', 'signed_up', '$pageleave'];

const iso = (t) => new Date(t).toISOString();
// HogQL gives times with microseconds and an offset.
const hogqlTime = (t) => `${iso(t).slice(0, 23)}000+00:00`;
const pad = (k, n) => String(k).padStart(n, '0');
const uuidOf = (prefix, k) => `${prefix}-0000-4000-8000-${pad(k, 12)}`;
const creator = (k) => ({ id: (k % 4) + 1, uuid: uuidOf('0190aaaa', (k % 4) + 1), distinct_id: `user-${(k % 4) + 1}`, first_name: `User ${(k % 4) + 1}`, email: `user${(k % 4) + 1}@example.com` });

const createPostHogApi = () => {
  const NOW = Date.now();
  const DAY0 = Math.floor((NOW - 10 * DAY) / DAY) * DAY;
  const START_DATE = iso(DAY0).slice(0, 10);
  let calls = 0;

  const person = (k, t) => ({ id: uuidOf('0191bbbb', k), uuid: uuidOf('0191bbbb', k), name: k % 3 ? `person${k}@example.com` : uuidOf('0191bbbb', k), distinct_ids: [`d-${k}`, ...(k % 5 ? [] : [`anon-${k}`])], properties: { email: k % 3 ? `person${k}@example.com` : undefined, plan: ['free', 'pro', 'team'][k % 3], $initial_browser: 'Chrome' }, is_identified: k % 3 !== 0, created_at: hogqlTime(t) });
  const flag = (k, t) => ({ id: 500 + k, key: `flag-${k}`, name: `Flag ${k}`, active: k % 7 !== 0, deleted: false, filters: { groups: [{ properties: [], rollout_percentage: k % 2 ? 50 : 100 }], multivariate: k % 10 === 0 ? { variants: [{ key: 'control', rollout_percentage: 50 }, { key: 'test', rollout_percentage: 50 }] } : null, payloads: {} }, rollout_percentage: k % 2 ? 50 : 100, ensure_experience_continuity: false, tags: k % 4 ? [] : ['billing'], experiment_set: k < 8 ? [900 + k] : [], is_simple_flag: k % 10 !== 0, created_by: creator(k), created_at: iso(t) });

  const event = (k, t) => {
    const name = EVENT_NAMES[k % EVENT_NAMES.length];
    const props = { $session_id: `sess-${Math.floor(k / 20)}`, $lib: k % 6 ? 'web' : 'posthog-python', $current_url: name === 'signed_up' ? null : `https://example.com/page/${k % 30}`, $browser: 'Chrome', plan: ['free', 'pro'][k % 2] };
    return { uuid: uuidOf(`0192${pad(Math.floor(k / 1e6), 4)}`, k), event: name, t, distinct_id: `d-${k % COUNTS.persons}`, person_id: uuidOf('0191bbbb', k % COUNTS.persons), properties: props, elements_chain: name === '$autocapture' ? 'button.btn:text="Sign up"nth-child="1"' : '' };
  };

  const build = () => {
    const d = {};
    d.persons = Array.from({ length: COUNTS.persons }, (_, k) => person(k, DAY0 - (k + 1) * HOUR));
    d.cohorts = Array.from({ length: COUNTS.cohorts }, (_, k) => ({ id: 70 + k, name: `Cohort ${k}`, description: k % 2 ? 'Paying customers' : '', is_static: k % 4 === 0, is_calculating: false, count: 100 + k, last_calculation: iso(DAY0 - k * HOUR), errors_calculating: 0, filters: { properties: { type: 'AND', values: [] } }, query: null, deleted: false, created_by: creator(k), created_at: iso(DAY0 - 30 * DAY) }));
    d.feature_flags = Array.from({ length: COUNTS.feature_flags }, (_, k) => flag(k, DAY0 - k * DAY));
    d.insights = Array.from({ length: COUNTS.insights }, (_, k) => ({ id: 1000 + k, short_id: `ins${pad(k, 5)}`, name: k % 5 ? `Insight ${k}` : null, derived_name: `Pageview count ${k}`, description: '', query: { kind: 'InsightVizNode', source: { kind: k % 2 ? 'TrendsQuery' : 'FunnelsQuery', series: [{ kind: 'EventsNode', event: '$pageview' }] } }, favorited: k % 9 === 0, deleted: false, dashboards: k < 50 ? [300 + (k % 25)] : [], tags: [], created_by: creator(k), created_at: iso(DAY0 - k * HOUR), last_modified_at: iso(DAY0 - k * MINUTE), last_refresh: k % 3 ? iso(DAY0) : null, saved: true }));
    d.dashboards = Array.from({ length: COUNTS.dashboards }, (_, k) => ({ id: 300 + k, name: `Dashboard ${k}`, description: '', pinned: k < 3, deleted: false, is_shared: k === 0, creation_mode: k % 2 ? 'template' : 'default', restriction_level: 21, tags: [], created_by: creator(k), created_at: iso(DAY0 - k * DAY), last_accessed_at: iso(DAY0) }));
    d.annotations = Array.from({ length: COUNTS.annotations }, (_, k) => ({ id: 20 + k, content: `Release ${k}`, date_marker: iso(DAY0 - k * DAY), creation_type: 'USR', dashboard_item: k % 10 ? null : 1000 + k, dashboard_id: null, scope: k % 10 ? 'project' : 'dashboard_item', deleted: false, created_by: creator(k), created_at: iso(DAY0 - k * DAY), updated_at: iso(DAY0 - k * DAY) }));
    d.experiments = Array.from({ length: COUNTS.experiments }, (_, k) => ({ id: 900 + k, name: `Experiment ${k}`, description: '', start_date: k % 3 ? iso(DAY0 - 20 * DAY) : null, end_date: k % 4 === 1 ? iso(DAY0 - 5 * DAY) : null, feature_flag_key: `flag-${k}`, feature_flag: { id: 500 + k, key: `flag-${k}` }, parameters: { minimum_detectable_effect: 5 }, metrics: [{ kind: 'ExperimentMetric', metric_type: 'mean' }], metrics_secondary: [], filters: {}, archived: false, type: 'product', created_by: creator(k), created_at: iso(DAY0 - 25 * DAY), updated_at: iso(DAY0 - k * DAY) }));
    d.surveys = Array.from({ length: COUNTS.surveys }, (_, k) => ({ id: uuidOf('0193cccc', k), name: `Survey ${k}`, description: '', type: ['popover', 'api', 'widget'][k % 3], linked_flag_id: k % 2 ? 500 + k : null, questions: [{ type: 'rating', question: 'How likely are you to recommend us?', scale: 10 }], conditions: null, appearance: { backgroundColor: '#eeeded' }, start_date: iso(DAY0 - 3 * DAY), end_date: null, archived: false, responses_limit: k ? null : 500, created_by: creator(k), created_at: iso(DAY0 - 4 * DAY) }));
    d.actions = Array.from({ length: COUNTS.actions }, (_, k) => ({ id: 40 + k, name: `Action ${k}`, description: '', tags: [], steps: [{ event: '$autocapture', selector: `#cta-${k}` }], deleted: false, is_calculating: false, last_calculated_at: iso(DAY0), created_by: creator(k), created_at: iso(DAY0 - k * DAY) }));
    d.event_definitions = Array.from({ length: COUNTS.event_definitions }, (_, k) => ({ id: uuidOf('0194dddd', k), name: k < EVENT_NAMES.length ? EVENT_NAMES[k] : `custom_event_${k}`, description: null, tags: [], verified: k < 2, is_action: false, owner: k % 5 ? null : creator(k), created_at: iso(DAY0 - 60 * DAY), last_seen_at: iso(DAY0 - k * HOUR), last_updated_at: iso(DAY0 - 60 * DAY) }));
    // One event every 15 seconds for 4 days from DAY0.
    d.events = Array.from({ length: 4 * 24 * 240 }, (_, k) => event(k, DAY0 + k * 15000));
    return d;
  };
  let data = build();

  const err = (status, type, code, detail) => ({ status, json: { type, code, detail, attr: null } });

  const list = (req, rows, path) => {
    const limit = Number(req.query.get('limit') || 100);
    const offset = Number(req.query.get('offset') || 0);
    if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(offset) || offset < 0) return err(400, 'validation_error', 'invalid_input', 'Invalid limit or offset.');
    const page = rows.slice(offset, offset + limit);
    const link = (o) => `${ORIGIN}${path}?limit=${limit}&offset=${o}`;
    return { json: { count: rows.length, next: offset + limit < rows.length ? link(offset + limit) : null, previous: offset > 0 ? link(Math.max(0, offset - limit)) : null, results: page } };
  };

  const query = (req) => {
    const body = req.body || {};
    const q = body.query || {};
    if (q.kind !== 'HogQLQuery' || typeof q.query !== 'string') return err(400, 'validation_error', 'invalid_input', 'query: kind must be one of the query kinds.');
    const text = q.query;
    if (/\bOFFSET\b/i.test(text)) return err(400, 'validation_error', 'invalid_input', 'OFFSET is not supported for queries made with a personal API key; use keyset pagination.');
    if (!/FROM events/.test(text)) return err(400, 'validation_error', 'invalid_input', 'Only the events table is in this recorded API.');
    const from = /timestamp >= toDateTime\((\d+)\)/.exec(text);
    const to = /timestamp < toDateTime\((\d+)\)/.exec(text);
    const names = /event IN \(([^)]*)\)/.exec(text);
    const limit = Math.min(Number((/LIMIT (\d+)/.exec(text) || [])[1] || 100), 50000);
    const wanted = names ? names[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '').replace(/\\'/g, "'")) : null;
    const rows = data.events
      .filter((e) => (!from || e.t >= Number(from[1]) * 1000) && (!to || e.t < Number(to[1]) * 1000) && (!wanted || wanted.includes(e.event)))
      .sort((a, b) => a.t - b.t || a.uuid.localeCompare(b.uuid));
    const columns = ['uuid', 'event', 'timestamp', 'distinct_id', 'person_id', 'session_id', 'current_url', 'lib', 'elements_chain', 'properties'];
    const results = rows.slice(0, limit).map((e) => [e.uuid, e.event, hogqlTime(e.t), e.distinct_id, e.person_id, e.properties.$session_id, e.properties.$current_url, e.properties.$lib, e.elements_chain, JSON.stringify(e.properties)]);
    return { json: { cache_key: null, clickhouse: 'SELECT ...', columns, error: null, hasMore: rows.length > limit, hogql: text, limit, offset: 0, query: text, results, timings: [], types: columns.map((c) => [c, c === 'timestamp' ? "DateTime64(6, 'UTC')" : 'String']) } };
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${API_KEY}`) return err(401, 'authentication_error', 'authentication_failed', 'Incorrect authentication credentials.');
    const m = /^\/api\/projects\/(\d+)\/(.*)$/.exec(req.path);
    if (!m) return err(404, 'invalid_request', 'not_found', 'Not found.');
    if (Number(m[1]) !== PROJECT_ID) return err(404, 'invalid_request', 'not_found', 'Not found.');
    const rest = m[2];
    if (rest === '') return { json: { id: PROJECT_ID, uuid: uuidOf('0190eeee', 1), organization: uuidOf('0190ffff', 1), api_token: 'phc_sample_project_token', name: 'Sample shop', timezone: 'Europe/Berlin', created_at: iso(DAY0 - 400 * DAY) } };
    if (rest === 'query/' && req.method === 'POST') return query(req);
    const name = rest.replace(/\/$/, '');
    if (!data[name] || req.method !== 'GET' || name === 'events') return err(404, 'invalid_request', 'not_found', 'Not found.');
    // One rate limit answer: the second page of insights, the first time.
    if (name === 'insights' && req.query.get('offset') === '100' && !createPostHogApi.throttled.has(data)) {
      createPostHogApi.throttled.add(data);
      return { ...err(429, 'throttled_error', 'throttled', 'Request was throttled. Expected available in 1 second.'), headers: { 'retry-after': '1' } };
    }
    return list(req, data[name], req.path);
  };

  return {
    apiKey: API_KEY,
    projectId: PROJECT_ID,
    origin: ORIGIN,
    startDate: START_DATE,
    handler,
    calls: () => calls,
    data: () => data,
    reset: () => { data = build(); },
    // A new person, a flag switched off, a new annotation, five new events.
    advance: () => {
      const now = Date.now();
      data.persons.push(person(COUNTS.persons, now - HOUR));
      data.feature_flags[3] = { ...data.feature_flags[3], active: false };
      data.annotations.push({ ...data.annotations[0], id: 20 + COUNTS.annotations, content: 'Release new', date_marker: iso(now - HOUR) });
      for (let k = 0; k < 5; k += 1) data.events.push(event(data.events.length, now - (5 - k) * MINUTE));
    },
  };
};
createPostHogApi.throttled = new WeakSet();

module.exports = { createPostHogApi, ORIGIN, API_KEY, PROJECT_ID };
