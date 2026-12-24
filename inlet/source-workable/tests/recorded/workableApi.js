'use strict';
// Recorded Workable API (SPI v3) for the tests, written by hand from
// Workable's own API reference (workable.readme.io), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// - https://<subdomain>.workable.com/spi/v3 (here acme), signed in with
//   Authorization: Bearer <access token>; a wrong token answers 401.
// - Lists take limit (50 by default, at most 100), since_id and max_id, and
//   are sorted by insertion time, oldest first. While more records follow,
//   the answer has paging.next: the next page's whole address, in the
//   www.workable.com/spi/v3/accounts/<subdomain>/... form the "What's new in
//   v3" page shows, with since_id set to the next record's ID (since_id is
//   inclusive) and the other filters kept.
// - jobs ({ jobs, paging }; state, updated_after), candidates ({ candidates,
//   paging }; updated_after), requisitions ({ requisitions, paging }), job
//   activities ({ activities }, one job at a time; the reference lists no ID
//   for an activity, so none is sent here). updated_after takes ISO 8601 or
//   Unix time.
// - The reference does not name the list key of members, recruiters,
//   stages, disqualification reasons and events; here members, recruiters,
//   stages and events come under their own names, and disqualification
//   reasons and departments as bare arrays (the departments reference shows
//   a bare array). Members are active only unless status=all; events leave
//   cancelled ones out unless include_cancelled=true, and take start_date.
// - Times are ISO 8601 in UTC, as "2015-06-08T00:00:00Z".
// - One 429 on the way, with Workable's X-Rate-Limit-* headers (an account
//   token may make 10 requests in 10 seconds).

const ORIGIN = 'https://acme.workable.com';
const NEXT_ORIGIN = 'https://www.workable.com';
const SUBDOMAIN = 'acme';
const TOKEN = 'recorded-workable-token-not-real';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const BEFORE = Date.parse('2024-06-01T00:00:00Z');
const COUNTS = { jobs: 40, oldJobs: 8, candidates: 450, oldCandidates: 30, members: 30, events: 60, oldEvents: 10, requisitions: 20 };

const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const hexId = (base, k) => (base + k).toString(16);
const STAGES = [['sourced', 'Sourced', 'sourced'], ['applied', 'Applied', 'applied'], ['shortlisted', 'Shortlisted', 'shortlisted'], ['assessment', 'Assessment', 'assessment'], ['phone-screen', 'Phone Screen', 'phone-screen'], ['interview', 'Interview', 'interview'], ['offer', 'Offer', 'offer'], ['hired', 'Hired', 'hired']].map(([slug, name, kind], position) => ({ slug, name, kind, position }));
const REASONS = ['Underqualified', 'Overqualified', 'Salary expectations', 'Position filled', 'Not a culture fit', 'Took another offer', 'Not interested anymore', 'Relocation'].map((description, k) => ({ id: hexId(0xd150, k), description, candidate_withdrew: k >= 5, position: k }));
const DEPARTMENTS = [['Engineering', null], ['Platform', 0], ['Data', 0], ['Revenue', null], ['Sales', 3], ['People', null]].map(([name, parent], k) => ({ id: hexId(0xde90, k), name, parent_id: parent === null ? null : hexId(0xde90, parent) }));

const createWorkableApi = () => {
  let data;
  let candidateCalls = 0;
  const memberId = (k) => hexId(0x13e0e00, k);
  const jobId = (k) => hexId(0x61884e0, k);
  const shortcode = (k) => `JOB${(0x1a2b + k).toString(16).toUpperCase()}`;

  const job = (k, at, state) => ({
    id: jobId(k),
    title: `Job ${k}`,
    full_title: `Job ${k} - ${k % 2 ? 'ENG' : 'REV'}`,
    shortcode: shortcode(k),
    code: k % 3 ? `ENG-${k}` : null,
    state: state || (k % 10 === 9 ? 'archived' : ['published', 'published', 'closed', 'draft'][k % 4]),
    confidential: k === 13,
    department: k % 2 ? 'Platform' : 'Sales',
    department_hierarchy: k % 2 ? [{ id: 1, name: 'Engineering' }, { id: 2, name: 'Platform' }] : [{ id: 4, name: 'Revenue' }, { id: 5, name: 'Sales' }],
    url: `https://apply.workable.com/j/${shortcode(k)}`,
    application_url: `https://apply.workable.com/j/${shortcode(k)}/apply`,
    shortlink: `https://apply.workable.com/j/${shortcode(k)}`,
    workplace_type: ['on_site', 'hybrid', 'remote'][k % 3],
    location: { location_str: k % 2 ? 'Skopje, Macedonia' : 'Berlin, Germany', country: k % 2 ? 'North Macedonia' : 'Germany', country_code: k % 2 ? 'MK' : 'DE', region: k % 2 ? 'Skopje' : 'Berlin', region_code: null, city: k % 2 ? 'Skopje' : 'Berlin', zip_code: k % 2 ? '1000' : '10115', telecommuting: k % 3 === 2, workplace_type: ['on_site', 'hybrid', 'remote'][k % 3] },
    locations: [{ country_code: k % 2 ? 'MK' : 'DE', country_name: k % 2 ? 'North Macedonia' : 'Germany', state_code: null, subregion: null, zip_code: null, city: k % 2 ? 'Skopje' : 'Berlin', coords: null, hidden: false }],
    salary: k % 3 === 0 ? { salary_from: 40000 + k * 500, salary_to: 60000 + k * 500, salary_currency: 'EUR' } : { salary_from: null, salary_to: null, salary_currency: null },
    keywords: k % 2 ? ['node', 'sql'] : ['sales'],
    created_at: iso(at - 30 * DAY),
    updated_at: iso(at),
  });

  const candidate = (k, at) => {
    const j = k % COUNTS.jobs;
    const stage = STAGES[k % STAGES.length];
    return {
      id: hexId(0xce4da00, k),
      name: `Candidate ${k}`,
      firstname: 'Candidate',
      lastname: String(k),
      headline: k % 4 ? `Engineer at Company ${k % 30}` : null,
      account: { subdomain: SUBDOMAIN, name: 'Acme' },
      job: { shortcode: shortcode(j), title: `Job ${j}` },
      stage: stage.name,
      stage_kind: stage.kind,
      disqualified: k % 9 === 8,
      withdrew: k % 27 === 26,
      disqualification_reason: k % 9 === 8 ? REASONS[k % 5].description : null,
      hired_at: stage.kind === 'hired' ? iso(at - HOUR) : null,
      sourced: k % 5 === 0,
      profile_url: `https://acme.workable.com/backend/jobs/${jobId(j)}/candidates/${hexId(0xce4da00, k)}`,
      address: k % 3 ? 'Skopje, North Macedonia' : null,
      phone: k % 2 ? `+389 70 555 ${String(k).padStart(3, '0')}` : null,
      email: `candidate${k}@example.com`,
      domain: ['linkedin.com', 'indeed.com', 'workable.com', null][k % 4],
      created_at: iso(at - 2 * DAY),
      updated_at: iso(at),
      resume_metadata: k % 2 ? { filename: `cv-${k}.pdf`, filetype: 'pdf', created_at: iso(at - 2 * DAY), updated_at: iso(at - 2 * DAY) } : null,
    };
  };

  const activity = (j, n, at) => ({
    action: n === 0 ? 'published' : ['applied', 'moved', 'comment', 'rating', 'disqualified'][n % 5],
    stage_name: n === 0 ? null : STAGES[n % STAGES.length].name,
    created_at: iso(at),
    body: n % 5 === 2 ? `Looks good (${j}/${n})` : n % 5 === 4 ? 'Not a fit' : null,
    candidate: n === 0 ? null : { id: hexId(0xce4da00, j + n * 40), name: `Candidate ${j + n * 40}` },
    member: { id: memberId((j + n) % COUNTS.members), name: `Member ${(j + n) % COUNTS.members}` },
    ...(n % 5 === 3 ? { rating: { score: 'thumbs_up' } } : {}),
  });

  const member = (k) => ({
    id: memberId(k),
    name: `Member ${k}`,
    headline: k % 2 ? 'Recruiter' : 'Hiring manager',
    email: `member${k}@example.com`,
    roles: k === 0 ? ['ats.admin', 'workable.superadmin'] : [['ats.simple'], ['ats.reviewer'], ['ats.admin', 'hris.admin']][k % 3],
    role: k === 0 ? 'admin' : ['simple', 'reviewer', 'admin'][k % 3],
    active: k < 26,
    collaboration_rules: k % 5 === 0 ? [{ role: 'hiring_manager', departments: [DEPARTMENTS[1].id], locations: [] }] : [],
  });

  const event = (k, at) => ({
    id: hexId(0xe7e0000, k),
    title: `Interview with Candidate ${k}`,
    description: k % 2 ? 'Bring the case study' : null,
    type: ['interview', 'call', 'meeting'][k % 3],
    starts_at: iso(at),
    ends_at: iso(at + HOUR),
    cancelled: k % 10 === 7,
    job: { id: jobId(k % COUNTS.jobs), shortcode: shortcode(k % COUNTS.jobs), title: `Job ${k % COUNTS.jobs}` },
    members: [{ id: memberId(k % COUNTS.members), name: `Member ${k % COUNTS.members}`, status: 'accepted' }],
    candidate: k % 3 === 2 ? null : { id: hexId(0xce4da00, 100 + k), name: `Candidate ${100 + k}` },
    conference: k % 3 === 1 ? { id: `conf-${k}`, url: `https://zoom.example.com/j/${k}`, type: 'zoom_meeting' } : null,
  });

  const requisition = (k, at) => ({
    id: hexId(0x7e90, k),
    code: `REQ-${100 + k}`,
    job: k % 4 === 3 ? null : { id: jobId(k), title: `Job ${k}` },
    department: { id: DEPARTMENTS[1 + (k % 2)].id, name: DEPARTMENTS[1 + (k % 2)].name },
    location: { location_str: 'Skopje, Macedonia', country: 'North Macedonia', country_code: 'MK', region: 'Skopje', region_code: null, city: 'Skopje', zip_code: '1000' },
    requester: { id: memberId(1), name: 'Member 1' },
    hiring_manager: { id: memberId(2 + (k % 5)), name: `Member ${2 + (k % 5)}` },
    owner: { id: memberId(1), name: 'Member 1' },
    plan_date: new Date(at).toISOString().slice(0, 10),
    start_date: new Date(at + 60 * DAY).toISOString().slice(0, 10),
    salary_range: { from: 40000 + k * 1000, to: 60000 + k * 1000, frequency: 'year', currency_iso: '978' },
    salary: k % 5 === 4 ? { amount: 50000 + k * 1000, frequency: 'year', currency_iso: '978' } : null,
    candidate_id: k % 5 === 4 ? hexId(0xce4da00, k) : null,
    employment_type: ['Full-time', 'Part-time', 'Contract'][k % 3],
    reason: ['new_hire', 'replacement', 'backfill'][k % 3],
    state: k % 5 === 4 ? 'filled' : ['open', 'approved', 'pending', 'draft'][k % 4],
    requisition_attributes: [{ name: 'Cost center', value: { body: `CC-${k % 4}`, choices: null } }],
    approval_groups: [{ id: hexId(0xa990, k), approvers: [{ id: memberId(0), name: 'Member 0', decision: 'approved' }] }],
  });

  const build = () => {
    data = {
      jobs: Array.from({ length: COUNTS.jobs }, (_, k) => job(k, k < COUNTS.oldJobs ? BEFORE + k * DAY : T0 + k * DAY)),
      candidates: Array.from({ length: COUNTS.candidates }, (_, k) => candidate(k, k < COUNTS.oldCandidates ? BEFORE + k * HOUR : T0 + k * 3 * HOUR)),
      activities: {},
      members: Array.from({ length: COUNTS.members }, (_, k) => member(k)),
      events: Array.from({ length: COUNTS.events }, (_, k) => event(k, k < COUNTS.oldEvents ? BEFORE + k * DAY : T0 + k * DAY)),
      requisitions: Array.from({ length: COUNTS.requisitions }, (_, k) => requisition(k, T0 + k * 7 * DAY)),
    };
    data.jobs.forEach((j, k) => {
      data.activities[j.shortcode] = Array.from({ length: 5 }, (_, n) => activity(k, n, Date.parse(j.created_at) + n * DAY));
    });
  };
  build();

  const fail = (status, error, headers) => ({ status, json: { error }, headers });
  const timeOf = (v) => (/^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v));

  // One page, oldest first, with paging.next while more records follow.
  const page = (req, resource, key, rows) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(400, 'limit must be between 1 and 100');
    let list = rows;
    if (req.query.has('since_id')) {
      const since = parseInt(req.query.get('since_id'), 16);
      if (!Number.isFinite(since)) return fail(400, 'Invalid since_id');
      list = list.filter((r) => parseInt(r.id, 16) >= since);
    }
    const out = list.slice(0, limit);
    const json = { [key]: out };
    if (list.length > limit) {
      const q = new URLSearchParams(req.query);
      q.set('limit', String(limit));
      q.set('since_id', list[limit].id);
      json.paging = { next: `${NEXT_ORIGIN}/spi/v3/accounts/${SUBDOMAIN}/${resource}?${q}` };
    }
    return { json };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Not authorized');
    const p = req.path.replace(/^\/spi\/v3\/accounts\/acme/, '').replace(/^\/spi\/v3/, '');
    const updatedAfter = req.query.has('updated_after') ? timeOf(req.query.get('updated_after')) : null;
    if (updatedAfter !== null && !Number.isFinite(updatedAfter)) return fail(400, 'updated_after must be ISO 8601 or Unix time');
    const changed = (rows) => (updatedAfter === null ? rows : rows.filter((r) => Date.parse(r.updated_at) > updatedAfter));
    if (p === '/jobs') {
      let rows = changed(data.jobs);
      if (req.query.has('state')) rows = rows.filter((j) => j.state === req.query.get('state'));
      return page(req, 'jobs', 'jobs', rows);
    }
    if (p === '/candidates') {
      if (req.query.has('since_id')) {
        candidateCalls += 1;
        if (candidateCalls === 1) return fail(429, 'Too many requests', { 'x-rate-limit-limit': '10', 'x-rate-limit-remaining': '0', 'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + 1) });
      }
      return page(req, 'candidates', 'candidates', changed(data.candidates));
    }
    const act = p.match(/^\/jobs\/([^/]+)\/activities$/);
    if (act) {
      if (!data.activities[act[1]]) return fail(404, 'Job not found');
      return { json: { activities: data.activities[act[1]] } };
    }
    if (p === '/members') {
      const status = req.query.get('status') || 'active';
      const rows = data.members.filter((m) => status === 'all' || (status === 'active' ? m.active : !m.active));
      return page(req, 'members', 'members', rows);
    }
    if (p === '/recruiters') return { json: { recruiters: [0, 1, 2, 3, 4].map((k) => ({ id: hexId(0x2ec0, k), name: `Agency recruiter ${k}`, email: `recruiter${k}@agency.example.com` })) } };
    if (p === '/stages') return { json: { stages: STAGES } };
    if (p === '/disqualification_reasons') return { json: REASONS };
    if (p === '/departments') return { json: DEPARTMENTS };
    if (p === '/events') {
      let rows = data.events;
      if (req.query.get('include_cancelled') !== 'true') rows = rows.filter((e) => !e.cancelled);
      if (req.query.has('start_date')) {
        const from = Date.parse(req.query.get('start_date'));
        if (!Number.isFinite(from)) return fail(400, 'Invalid start_date');
        rows = rows.filter((e) => Date.parse(e.starts_at) >= from);
      }
      return page(req, 'events', 'events', rows);
    }
    if (p === '/requisitions') return page(req, 'requisitions', 'requisitions', data.requisitions);
    return fail(404, 'Not found');
  };

  return {
    token: TOKEN,
    subdomain: SUBDOMAIN,
    origin: ORIGIN,
    nextOrigin: NEXT_ORIGIN,
    handler,
    data: () => data,
    // Two new jobs and one changed (each with a new activity), four new
    // candidates and three changed, a new event and a member who left.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 2; k += 1) {
        const j = job(COUNTS.jobs + k, now - (2 - k) * 10 * MIN, 'published');
        data.jobs.push(j);
        data.activities[j.shortcode] = [activity(COUNTS.jobs + k, 0, now - (2 - k) * 10 * MIN)];
      }
      const changedJob = data.jobs[20];
      changedJob.state = 'closed';
      changedJob.updated_at = iso(now - 5 * MIN);
      data.activities[changedJob.shortcode].push(activity(20, 5, now - 5 * MIN));
      for (let k = 0; k < 4; k += 1) data.candidates.push(candidate(COUNTS.candidates + k, now - (4 - k) * 5 * MIN));
      for (const k of [100, 200, 300]) {
        const c = data.candidates[k];
        c.stage = 'Offer';
        c.stage_kind = 'offer';
        c.updated_at = iso(now - 3 * MIN);
      }
      data.events.push(event(COUNTS.events, now + DAY));
      data.members[5].active = false;
    },
  };
};

module.exports = { createWorkableApi, ORIGIN, NEXT_ORIGIN };
