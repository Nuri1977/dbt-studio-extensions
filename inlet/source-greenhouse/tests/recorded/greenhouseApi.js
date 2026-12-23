'use strict';
// Recorded Greenhouse Harvest API v3 for the tests, written from Greenhouse's
// own Harvest v3 docs (harvestdocs.greenhouse.io). NOT captured from a real
// account: every record here is sample data made up in the documented shape.
//
// - Sign-in: POST https://auth.greenhouse.io/token with HTTP Basic
//   (client ID : client secret), a form body grant_type=client_credentials
//   and an optional sub (the user to act as); answers
//   { token_type: 'Bearer', access_token, expires_in: 3600 }.
// - Lists: GET https://harvest.greenhouse.io/v3/<resource> with
//   Authorization: Bearer <token>. The answer is a bare JSON array, sorted by
//   id descending. per_page 1 to 500 (default 100). The next page is only in
//   the Link header (rel="next", no prev or last), as ?cursor=<opaque> that
//   must be the only query parameter (422 otherwise). Date filters are
//   written updated_at=gte|2025-01-01T00:00:00Z (operators gte, gt, lte, lt),
//   the form the "List endpoints" guide shows.
// - Times are ISO 8601 in UTC with milliseconds; dates (sent_on, starts_on,
//   all_day_start_on) are YYYY-MM-DD.
// - One 429 with Retry-After on the way, as the rate limiting guide says.

const TOKEN_ORIGIN = 'https://auth.greenhouse.io';
const ORIGIN = 'https://harvest.greenhouse.io';
const CLIENT_ID = 'recorded-greenhouse-client';
const CLIENT_SECRET = 'recorded-greenhouse-secret';
const ACCESS = 'recorded-greenhouse-access-token';
const HOUR = 3600 * 1000;
const MIN = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const BEFORE = Date.parse('2024-06-01T00:00:00Z');

const iso = (ms) => new Date(ms).toISOString();
const day = (ms) => iso(ms).slice(0, 10);
const fail = (status, message, headers) => ({ status, json: { error: { message } }, headers });

const createGreenhouseApi = () => {
  let data;
  let calls = 0;
  const tokens = [];

  const candidate = (k, at) => ({
    id: 100000 + k,
    first_name: 'Candidate',
    last_name: String(k),
    preferred_name: k % 7 === 0 ? `Cand ${k}` : null,
    company: k % 3 ? `Company ${k % 50}` : null,
    title: k % 3 ? 'Engineer' : null,
    created_at: iso(at - 2 * HOUR),
    updated_at: iso(at),
    can_email: k % 10 !== 0,
    time_zone: 'Central Europe Time',
    last_activity_at: iso(at),
    private: k % 25 === 0,
    tags: k % 4 === 0 ? ['referral'] : [],
    linked_user_ids: [],
    phone_numbers: [{ value: `+389 2 555 ${String(k).padStart(4, '0')}`, type: 'mobile' }],
    addresses: [{ value: `${k} Main St\nSkopje`, type: 'home' }],
    email_addresses: [{ value: `candidate${k}@example.com`, type: 'personal' }],
    website_addresses: [],
    social_media_addresses: k % 5 === 0 ? [{ value: `linkedin.com/in/candidate${k}` }] : [],
    custom_fields: { desired_salary: { name: 'Desired salary', type: 'short_text', value: String(50000 + (k % 20) * 1000) } },
  });

  const application = (k, at) => ({
    id: 200000 + k,
    created_at: iso(at - HOUR),
    updated_at: iso(at),
    agency_note_id: null,
    candidate_id: 100000 + (k % 1200),
    coordinator_id: 900 + (k % 5),
    job_id: 3000 + (k % 40),
    job_post_id: k % 9 === 0 ? null : 4000 + (k % 55),
    recruiter_id: 900 + (k % 7),
    referrer_id: k % 11 === 0 ? 77 : null,
    rejection_reason_id: k % 6 === 5 ? 12 : null,
    source_id: 10 + (k % 8),
    stage_id: k % 6 === 5 ? null : 600 + (k % 5),
    job_interview_stage_id: k % 6 === 5 ? null : 700 + (k % 5),
    stage_name: k % 6 === 5 ? null : ['Application Review', 'Phone Screen', 'Face to Face', 'Reference Check', 'Offer'][k % 5],
    status: k % 6 === 5 ? 'rejected' : 'in_process',
    needs_decision: false,
    prospect: false,
    rejected_at: k % 6 === 5 ? iso(at) : null,
    last_activity_at: iso(at),
    location_address: null,
    answers: [{ question: 'How did you hear about us?', answer: 'A friend' }],
    prospective_job_ids: [],
    custom_fields: null,
  });

  const job = (k, at) => ({
    id: 3000 + k,
    created_at: iso(at - 24 * HOUR),
    updated_at: iso(at),
    name: `Job ${k}`,
    requisition_id: `REQ-${k}`,
    notes: null,
    confidential: k === 13,
    status: k % 10 === 9 ? 'closed' : 'open',
    opened_at: iso(at - 24 * HOUR),
    closed_at: k % 10 === 9 ? iso(at) : null,
    is_template: false,
    copied_from_id: null,
    department_id: 50 + (k % 8),
    external_department_id: null,
    office_ids: [80 + (k % 5)],
    external_office_ids: [],
    custom_fields: { employment_type: { name: 'Employment Type', type: 'single_select', value: k % 4 ? 'Full-time' : 'Contract' } },
  });

  const jobPost = (k, at) => ({
    id: 4000 + k,
    created_at: iso(at - HOUR),
    updated_at: iso(at),
    title: `Job ${k % 40}`,
    internal: k >= 40,
    active: true,
    live: k % 8 !== 7,
    featured: k === 0,
    first_published_at: iso(at),
    content: `<p>About job ${k % 40}</p>`,
    language: 'en',
    public_url: k >= 40 ? null : `https://job-boards.greenhouse.io/rosetta/jobs/${4000 + k}`,
    demographic_question_set_id: null,
    job_id: 3000 + (k % 40),
    job_board_id: k >= 40 ? 2 : 1,
    questions: [{ id: null, description: null, answer_type: 'short_text', required: true, private: false, label: 'First Name', name: 'first_name', options: [] }],
  });

  const offer = (k, at, extra = {}) => ({
    id: 5000 + k,
    created_at: iso(at - HOUR),
    updated_at: iso(at),
    version: 1,
    application_id: 200000 + k * 7,
    job_id: 3000 + ((k * 7) % 40),
    candidate_id: 100000 + ((k * 7) % 1200),
    opening_id: 8000 + k,
    status: k % 5 === 4 ? 'Rejected' : k % 2 ? 'Accepted' : 'Created',
    starts_on: day(at + 30 * 24 * HOUR),
    sent_on: day(at),
    resolved_at: k % 2 ? iso(at) : null,
    custom_fields: { salary: { name: 'Salary', type: 'currency', value: { unit: 'USD', amount: String(60000 + k * 500) } } },
    ...extra,
  });

  const interview = (k, at) => ({
    id: 6000 + k,
    application_id: 200000 + k * 3,
    job_id: 3000 + ((k * 3) % 40),
    job_interview_id: 710 + (k % 4),
    external_event_id: `evt-${k}`,
    starts_at: k % 20 === 19 ? null : iso(at + 24 * HOUR),
    ends_at: k % 20 === 19 ? null : iso(at + 25 * HOUR),
    all_day_start_on: k % 20 === 19 ? day(at + 24 * HOUR) : null,
    all_day_end_on: k % 20 === 19 ? day(at + 24 * HOUR) : null,
    location: k % 2 ? 'Room 1' : null,
    status: k % 3 ? 'scheduled' : 'complete',
    organizer_id: 900 + (k % 5),
    scheduled_at: iso(at),
    availability_received_at: null,
    video_conferencing_url: k % 2 ? null : `https://meet.example.com/${k}`,
    created_at: iso(at - HOUR),
    updated_at: iso(at),
  });

  const scorecard = (k, at, extra = {}) => ({
    id: 7000 + k,
    created_at: iso(at - HOUR),
    updated_at: iso(at),
    interview_kit_id: 720 + (k % 4),
    interviewer_id: 900 + (k % 9),
    interviewed_at: iso(at - 2 * HOUR),
    notes: 'Strong on systems design.',
    notes_with_tags: 'Strong on systems design.',
    submitter_id: 900 + (k % 9),
    candidate_rating: ['strong_yes', 'yes', 'mixed', 'no', 'strong_no'][k % 5],
    private_notes: k % 4 === 0 ? 'Salary expectations high.' : null,
    private_notes_with_tags: null,
    status: k % 13 === 0 ? 'draft' : 'complete',
    public_notes: null,
    public_notes_with_tags: null,
    application_id: 200000 + k * 5,
    submitted_at: k % 13 === 0 ? null : iso(at),
    ...extra,
  });

  const user = (k, at) => ({
    id: 900 + k,
    created_at: iso(at - 24 * HOUR),
    updated_at: iso(at),
    first_name: 'User',
    last_name: String(k),
    primary_email: `user${k}@rosetta.example`,
    job_title: k % 3 ? 'Recruiter' : 'Hiring Manager',
    agency_id: null,
    name: `User ${k}`,
    deactivated: false,
    site_admin: k === 0,
    employee_id: `E${100 + k}`,
    linked_candidate_ids: [],
    office_ids: [80 + (k % 5)],
    department_ids: [50 + (k % 8)],
    interviewer_tags: k % 4 === 0 ? [{ id: 1, name: 'Bar raiser' }] : [],
    emails: [`user${k}@rosetta.example`],
    custom_fields: null,
  });

  const build = () => {
    // 1,220 candidates: 20 last changed in 2024 (before the start date) and
    // 1,200 every 3 hours from January 2025; 1,300 applications every 2
    // hours; the rest spaced far more than the 10 minute look-back apart.
    const candidates = [];
    for (let k = 0; k < 20; k += 1) candidates.push(candidate(1500 + k, BEFORE + k * 24 * HOUR));
    for (let k = 0; k < 1200; k += 1) candidates.push(candidate(k, T0 + k * 3 * HOUR + 5 * MIN));
    data = {
      candidates,
      applications: Array.from({ length: 1300 }, (_, k) => application(k, T0 + k * 2 * HOUR + 7 * MIN)),
      jobs: Array.from({ length: 40 }, (_, k) => job(k, T0 + k * 24 * HOUR + 11 * MIN)),
      job_posts: Array.from({ length: 55 }, (_, k) => jobPost(k, T0 + k * 12 * HOUR + 13 * MIN)),
      offers: Array.from({ length: 60 }, (_, k) => offer(k, T0 + k * 10 * HOUR + 17 * MIN)),
      interviews: Array.from({ length: 300 }, (_, k) => interview(k, T0 + k * 5 * HOUR + 19 * MIN)),
      scorecards: Array.from({ length: 260 }, (_, k) => scorecard(k, T0 + k * 6 * HOUR + 23 * MIN)),
      users: Array.from({ length: 25 }, (_, k) => user(k, T0 + k * 48 * HOUR + 29 * MIN)),
      departments: Array.from({ length: 8 }, (_, k) => ({ id: 50 + k, name: ['Engineering', 'Sales', 'Marketing', 'Support', 'Finance', 'People', 'Design', 'Platform'][k], created_at: iso(T0 + k * 24 * HOUR), updated_at: iso(T0 + k * 24 * HOUR + 31 * MIN), parent_id: k === 7 ? 50 : null, external_id: null, external_parent_id: null })),
      offices: Array.from({ length: 5 }, (_, k) => ({ id: 80 + k, created_at: iso(T0 + k * 24 * HOUR), updated_at: iso(T0 + k * 24 * HOUR + 37 * MIN), name: ['Skopje', 'Berlin', 'New York', 'Remote', 'Ohrid'][k], parent_id: k === 4 ? 80 : null, external_id: null, external_parent_id: null, location: ['Skopje, MK', 'Berlin, DE', 'New York, NY', null, 'Ohrid, MK'][k], primary_in_house_contact_user_id: k === 3 ? null : 900 + k })),
    };
  };
  build();

  const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const decode = (s) => {
    try {
      return JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
    } catch (e) {
      return null;
    }
  };
  const OPS = { gte: (a, b) => a >= b, gt: (a, b) => a > b, lte: (a, b) => a <= b, lt: (a, b) => a < b };

  const list = (name, req) => {
    let state;
    const cursor = req.query.get('cursor');
    if (cursor !== null) {
      if ([...req.query.keys()].length !== 1) return fail(422, 'cursor must be the only query parameter');
      state = decode(cursor);
      if (!state || state.r !== name) return fail(422, 'Invalid cursor');
    } else {
      const perPage = req.query.has('per_page') ? Number(req.query.get('per_page')) : 100;
      if (!(Number.isInteger(perPage) && perPage >= 1 && perPage <= 500)) return fail(422, 'per_page must be an integer between 1 and 500');
      let filter = null;
      for (const field of ['created_at', 'updated_at']) {
        const raw = req.query.get(field);
        if (raw === null) continue; // eslint-disable-line no-continue
        if (filter) return fail(422, 'Use only one of created_at and updated_at');
        const m = /^(gte|gt|lte|lt)\|(.+)$/.exec(raw);
        if (!m || Number.isNaN(Date.parse(m[2]))) return fail(422, `${field} is invalid`);
        filter = [field, m[1], Date.parse(m[2])];
      }
      for (const key of req.query.keys()) if (/\[/.test(key)) return fail(422, `${key} is not a valid parameter`);
      state = { r: name, offset: 0, perPage, filter };
    }
    let rows = data[name];
    if (state.filter) {
      const [field, op, at] = state.filter;
      rows = rows.filter((r) => OPS[op](Date.parse(r[field]), at));
    }
    rows = [...rows].sort((a, b) => b.id - a.id);
    const page = rows.slice(state.offset, state.offset + state.perPage);
    const headers = { 'x-ratelimit-limit': '75', 'x-ratelimit-remaining': '70', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 30) };
    if (state.offset + state.perPage < rows.length) headers.link = `<${ORIGIN}/v3/${name}?cursor=${encode({ ...state, offset: state.offset + state.perPage })}>; rel="next"`;
    return { json: page, headers };
  };

  const tokenHandler = (req) => {
    const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
    if (req.method !== 'POST' || req.path !== '/token') return { status: 404, json: { error: 'not_found' } };
    if (req.headers.authorization !== basic) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
    const body = req.body || {};
    if (body.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'grant_type must be client_credentials' } };
    tokens.push({ sub: body.sub });
    return { json: { token_type: 'Bearer', access_token: ACCESS, expires_in: 3600 } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${ACCESS}`) return fail(401, 'Invalid or expired access token');
    calls += 1;
    if (calls === 4) return { status: 429, json: { error: { message: 'Rate limit exceeded' } }, headers: { 'retry-after': '1', 'x-ratelimit-remaining': '0' } };
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const m = /^\/v3\/([a-z_]+)$/.exec(req.path);
    if (!m || !data[m[1]]) return fail(404, 'Not found');
    return list(m[1], req);
  };

  return {
    tokenOrigin: TOKEN_ORIGIN,
    origin: ORIGIN,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    tokenHandler,
    handler,
    tokens: () => tokens,
    reset: build,
    // Three new candidates and one changed; two new applications and one
    // hired; one job closed; one new offer and one accepted; two new
    // interviews; one draft scorecard completed; one user deactivated.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.candidates.push(candidate(2000 + k, now - 10 * MIN + k * MIN));
      Object.assign(data.candidates.find((c) => c.id === 100010), { email_addresses: [{ value: 'changed10@example.com', type: 'work' }], updated_at: iso(now - 2 * MIN) });
      data.applications.push(application(1300, now - 9 * MIN), application(1301, now - 8 * MIN));
      Object.assign(data.applications.find((a) => a.id === 200005), { status: 'hired', stage_id: null, job_interview_stage_id: null, stage_name: null, rejected_at: null, rejection_reason_id: null, updated_at: iso(now - 3 * MIN) });
      Object.assign(data.jobs.find((j) => j.id === 3001), { status: 'closed', closed_at: iso(now - 4 * MIN), updated_at: iso(now - 4 * MIN) });
      data.offers.push(offer(60, now - 7 * MIN));
      Object.assign(data.offers.find((o) => o.id === 5000), { status: 'Accepted', resolved_at: iso(now - 5 * MIN), updated_at: iso(now - 5 * MIN) });
      data.interviews.push(interview(300, now - 6 * MIN), interview(301, now - 5 * MIN));
      Object.assign(data.scorecards.find((s) => s.id === 7013), { status: 'complete', submitted_at: iso(now - 6 * MIN), updated_at: iso(now - 6 * MIN) });
      Object.assign(data.users.find((u) => u.id === 903), { deactivated: true, updated_at: iso(now - 7 * MIN) });
    },
  };
};

module.exports = { createGreenhouseApi };
