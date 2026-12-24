'use strict';
// Recorded BugSnag Data Access API for the tests, written by hand from
// BugSnag's API reference (bugsnagapiv2.docs.apiary.io and the BugSnag
// docs), in the shape it documents. NOT captured from a real account: every
// record here is sample data made up for the tests.
//
// https://api.bugsnag.com with "Authorization: token <personal auth token>"
// and X-Version: 2; a wrong token answers 401 { errors: ['Invalid token'] }.
// Lists are plain arrays, per_page (at most 100) a page, with the next page
// in the Link header (rel="next"). Errors take sort=last_seen and
// direction=desc; events sort=timestamp and direction=desc. One 429 on the
// way, with Retry-After.

const ORIGIN = 'https://api.bugsnag.com';
const TOKEN = 'recorded0bugsnag1personal2auth3token4';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2024-02-01T00:00:00Z');
const hex = (n, len = 24) => n.toString(16).padStart(len, '0');

const createBugsnagApi = () => {
  let calls = 0;
  const iso = (t) => new Date(t).toISOString();
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const ORGS = [{ id: hex(1), name: 'Example Org', slug: 'example-org', creator: { id: hex(500), email: 'dev0@example.com' }, billing_emails: ['billing@example.com'], auto_upgrade: false, created_at: iso(T0), updated_at: iso(T0 + DAY) }];
  const PROJECTS = [0, 1, 2, 3].map((k) => ({ id: hex(100 + k), organization_id: ORGS[0].id, slug: `app-${k}`, name: `App ${k}`, api_key: 'never-read', type: ['rails', 'js', 'android', 'ios'][k], language: ['ruby', 'javascript', 'kotlin', 'swift'][k], is_full_view: true, release_stages: ['production', 'staging'], open_error_count: 10 + k, for_review_error_count: k, collaborators_count: 9, teams_count: 1, html_url: `https://app.bugsnag.com/example-org/app-${k}`, created_at: iso(T0 + k * DAY), updated_at: iso(T0 + 20 * DAY) }));
  // Errors: one seen every 2 hours per project, the newest 30 minutes before
  // today's UTC midnight; events: one every 30 minutes per project. Laid out
  // from midnight so counts from a day's start do not change with the time
  // of day.
  const error = (p, k, seen) => ({ id: hex(10000 + p * 1000 + k), project_id: PROJECTS[p].id, error_class: ['TypeError', 'NoMethodError', 'NullPointerException', 'EXC_BAD_ACCESS'][p], message: `cannot read property x${k}`, context: `/page/${k % 9}`, severity: ['error', 'warning', 'info'][k % 3], original_severity: 'error', overridden_severity: k % 3 ? 'warning' : null, status: ['open', 'fixed', 'snoozed', 'ignored', 'in progress'][k % 5], events: 1 + (k % 40), unthrottled_occurrence_count: 1 + (k % 40), users: k % 12, release_stages: ['production'], grouping_reason: 'frame-code', grouping_fields: { file: 'app.js', lineNumber: k }, comment_count: k % 2, url: `https://app.bugsnag.com/example-org/app-${p}/errors/${hex(10000 + p * 1000 + k)}`, first_seen: iso(seen - 5 * DAY), last_seen: iso(seen), first_seen_unfiltered: iso(seen - 5 * DAY), last_seen_unfiltered: iso(seen) });
  const event = (p, k, at) => ({ id: hex(1e6 + p * 1e5 + k), url: `https://api.bugsnag.com/projects/${PROJECTS[p].id}/events/${hex(1e6 + p * 1e5 + k)}`, project_url: `https://api.bugsnag.com/projects/${PROJECTS[p].id}`, is_full_report: false, error_id: hex(10000 + p * 1000 + (k % 200)), received_at: iso(at), exceptions: [{ errorClass: 'TypeError', message: `cannot read property x${k % 200}`, stacktrace: [] }], severity: 'error', context: '/checkout', unhandled: k % 4 === 0, app: { releaseStage: 'production', version: `1.${k % 5}.0` }, device: { osName: 'Mac OS', osVersion: '14.1', browserName: 'Chrome' }, user: { id: `u${k % 50}` } });
  const data = {
    errors: PROJECTS.map((_, p) => Array.from({ length: 600 }, (__, k) => error(p, k, MIDNIGHT - 30 * MINUTE - k * 2 * HOUR))),
    events: PROJECTS.map((_, p) => Array.from({ length: 2400 }, (__, k) => event(p, k, MIDNIGHT - 15 * MINUTE - k * 30 * MINUTE))),
    collaborators: Array.from({ length: 9 }, (_, k) => ({ id: hex(500 + k), name: `Dev ${k}`, email: `dev${k}@example.com`, is_admin: k === 0, pending_invitation: k === 8, two_factor_enabled: k % 2 === 0, last_request_at: iso(NOW - k * HOUR), created_at: iso(T0 + k * DAY) })),
  };
  const releases = PROJECTS.map((_, p) => Array.from({ length: 30 }, (__, k) => ({ id: hex(70000 + p * 100 + k), release_stage: { name: 'production' }, app_version: `1.${k}.0`, app_version_code: null, app_bundle_version: null, build_label: null, builder_name: 'ci', release_source: 'build_api', source_control: { provider: 'github', repository: `https://github.com/example-org/app-${p}`, revision: `sha${k}` }, errors_introduced_count: k % 4, errors_seen_count: k % 9, sessions_count_in_last_24h: 0, total_sessions_count: 100 * k, unhandled_sessions_count: k, accumulative_daily_users_seen: 20 * k, accumulative_daily_users_with_unhandled: k, release_time: iso(T0 + k * 7 * DAY) })));

  const list = (req, rows) => {
    const per = Number(req.query.get('per_page') || 30);
    if (!(per >= 1 && per <= 100)) return { status: 400, json: { errors: ['per_page must be between 1 and 100'] } };
    const offset = Number(req.query.get('offset') || 0);
    const out = rows.slice(offset, offset + per);
    const headers = {};
    if (offset + per < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('offset', String(offset + per));
      headers.link = `<${ORIGIN}${req.path}?${q}>; rel="next"`;
    }
    headers['x-total-count'] = String(rows.length);
    return { json: out, headers };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `token ${TOKEN}`) return { status: 401, json: { errors: ['Invalid token'] } };
    if (req.headers['x-version'] !== '2') return { status: 400, json: { errors: ['X-Version header must be 2'] } };
    calls += 1;
    if (calls === 8) return { status: 429, headers: { 'retry-after': '0' }, json: { errors: ['Rate limit exceeded'] } };
    if (req.method !== 'GET') return { status: 405, json: { errors: ['Method not allowed'] } };
    const p = req.path;
    if (p === '/user') return { json: { id: hex(500), name: 'Dev 0', email: 'dev0@example.com', two_factor_enabled: true } };
    if (p === '/user/organizations') return list(req, ORGS);
    let m;
    if ((m = /^\/organizations\/([^/]+)\/(collaborators|projects)$/.exec(p))) {
      if (m[1] !== ORGS[0].id) return { status: 404, json: { errors: ['Not found'] } };
      return list(req, m[2] === 'projects' ? PROJECTS : data.collaborators);
    }
    if ((m = /^\/projects\/([^/]+)\/(errors|events|releases)$/.exec(p))) {
      const i = PROJECTS.findIndex((x) => x.id === m[1]);
      if (i < 0) return { status: 404, json: { errors: ['Not found'] } };
      if (m[2] === 'releases') return list(req, releases[i]);
      if (m[2] === 'errors') {
        const rows = data.errors[i].slice().sort((a, b) => Date.parse(b.last_seen) - Date.parse(a.last_seen));
        if (req.query.get('direction') === 'asc') rows.reverse();
        return list(req, rows);
      }
      const rows = data.events[i].slice().sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at));
      return list(req, rows);
    }
    return { status: 404, json: { errors: ['Not found'] } };
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    // In the first project, an old error seen again and a new error, with
    // three new events; a new collaborator.
    advance: () => {
      const at = MIDNIGHT - 5 * MINUTE;
      const again = data.errors[0][300];
      Object.assign(again, { last_seen: iso(at), events: again.events + 1, status: 'open' });
      data.errors[0].push(error(0, 600, at + MINUTE));
      for (let j = 0; j < 3; j += 1) data.events[0].push(event(0, 5000 + j, at + j * 1000));
      data.collaborators.push({ ...data.collaborators[1], id: hex(509), email: 'dev9@example.com', name: 'Dev 9' });
    },
  };
};

module.exports = { createBugsnagApi, ORIGIN };
