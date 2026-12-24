'use strict';
// Recorded Lever API (v1) for the tests, written by hand from Lever's own
// API reference (hire.lever.co/developer/documentation), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// - https://api.lever.co/v1 (api.sandbox.lever.co for a sandbox), signed in
//   with HTTP Basic: the API key as the user name and an empty password. A
//   wrong key answers 401 { code, message }.
// - Lists answer { data: [...], hasNext, next }. limit is 1 to 100 (100 by
//   default); offset is the opaque next token of the page before, there
//   only while hasNext is true.
// - Times are numbers: milliseconds since 1970 (createdAt, updatedAt,
//   archived.archivedAt, date of an interview ...).
// - GET /opportunities takes updated_at_start (milliseconds, inclusive) and
//   lists newest first (by createdAt). GET /users leaves deactivated users
//   out unless includeDeactivated=true. Offers, interviews and feedback are
//   listed one opportunity at a time under /opportunities/:id/.
// - One 429 on the way (Lever limits a key to about 10 requests a second).

const ORIGIN = 'https://api.lever.co';
const API_KEY = 'recorded-lever-api-key-not-real';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const BEFORE = Date.parse('2024-06-01T00:00:00Z');
const COUNTS = { opportunities: 300, old: 20, postings: 45, requisitions: 30, users: 25 };

const uid = (prefix, k) => `${prefix}${String(k).padStart(4, '0')}-1111-4aaa-8bbb-${String(k).padStart(12, '0')}`;
const STAGES = ['Lead', 'Reached out', 'Responded', 'New applicant', 'Recruiter screen', 'Phone interview', 'On-site interview', 'Offer'].map((text, k) => ({ id: uid('5ea0', k), text }));
const REASONS = ['Hired', 'Underqualified', 'Overqualified', 'Timing', 'Withdrew', 'Unresponsive', 'Position closed', 'Culture', 'Location', 'Compensation'].map((text, k) => ({ id: uid('a7c0', k), text, status: k === 7 ? 'inactive' : 'active', type: k === 0 ? 'hired' : 'non-hired' }));
const SOURCES = ['LinkedIn', 'Referral', 'Company website', 'Indeed', 'AngelList', 'Agency', 'Event', 'GitHub', 'Twitter', 'University', 'Glassdoor', 'Other'];
const TAGS = ['Engineering', 'Sales', 'Senior', 'Junior', 'Remote', 'Skopje', 'Berlin', 'Backend', 'Frontend', 'Data', 'Design', 'Priority', 'Silver medalist', 'Rehire', 'Intern'];

const createLeverApi = () => {
  let data;
  let opportunityCalls = 0;
  const userId = (k) => uid('0e50', k);

  const opportunity = (k, at) => ({
    id: uid('0bb0', k),
    name: `Candidate ${k}`,
    headline: k % 4 ? `Engineer at Company ${k % 30}` : '',
    contact: uid('c0c0', k % 280),
    emails: [`candidate${k}@example.com`],
    phones: k % 3 ? [{ type: 'mobile', value: `+389 70 555 ${String(k).padStart(3, '0')}` }] : [],
    confidentiality: k % 25 === 0 ? 'confidential' : 'non-confidential',
    location: k % 2 ? 'Skopje' : 'Berlin',
    links: k % 5 === 0 ? [`https://example.com/portfolio/${k}`] : [],
    archived: k % 7 === 6 ? { reason: REASONS[1 + (k % 9)].id, archivedAt: at - HOUR } : null,
    createdAt: at - 3 * DAY,
    updatedAt: at,
    lastInteractionAt: at - 30 * MIN,
    lastAdvancedAt: at - 2 * HOUR,
    snoozedUntil: k % 50 === 1 ? at + 30 * DAY : null,
    stage: STAGES[k % STAGES.length].id,
    stageChanges: [{ toStageId: STAGES[0].id, toStageIndex: 0, updatedAt: at - 3 * DAY, userId: userId(k % 20) }, { toStageId: STAGES[k % STAGES.length].id, toStageIndex: k % STAGES.length, updatedAt: at - 2 * HOUR, userId: userId(k % 20) }],
    owner: userId(k % 20),
    followers: [userId(k % 20), userId((k + 1) % 20)],
    tags: k % 3 ? [TAGS[k % TAGS.length]] : [],
    sources: [SOURCES[k % SOURCES.length]],
    origin: ['applied', 'sourced', 'referred', 'agency', 'internal', 'university'][k % 6],
    sourcedBy: k % 6 === 1 ? userId(k % 20) : null,
    applications: [uid('a990', k)],
    resume: null,
    isAnonymized: false,
    dataProtection: { store: { allowed: true, expiresAt: null }, contact: { allowed: true, expiresAt: null } },
    urls: { list: 'https://hire.lever.co/candidates', show: `https://hire.lever.co/candidates/${uid('0bb0', k)}` },
  });

  const posting = (k, at) => ({
    id: uid('9050', k),
    text: `Job ${k}`,
    createdAt: at - 30 * DAY,
    updatedAt: at,
    user: userId(k % 20),
    owner: userId((k + 2) % 20),
    hiringManager: k % 4 ? userId((k + 3) % 20) : null,
    confidentiality: 'non-confidential',
    categories: { team: ['Platform', 'Data', 'Sales'][k % 3], department: k % 2 ? 'Engineering' : 'Revenue', location: k % 2 ? 'Skopje' : 'Berlin', allLocations: k % 5 === 0 ? ['Skopje', 'Berlin'] : [k % 2 ? 'Skopje' : 'Berlin'], commitment: k % 6 === 5 ? 'Contract' : 'Full-time', level: k % 3 ? 'Senior' : 'Mid' },
    content: { description: `About job ${k}.`, descriptionHtml: `<p>About job ${k}.</p>`, lists: [{ text: 'Requirements', content: '<li>Node.js</li>' }], closing: '', closingHtml: '' },
    country: k % 2 ? 'MK' : 'DE',
    followers: [userId(k % 20)],
    tags: [TAGS[k % TAGS.length]],
    state: ['published', 'published', 'internal', 'closed', 'draft'][k % 5],
    distributionChannels: k % 5 < 2 ? ['public', 'internal'] : ['internal'],
    reqCode: `REQ-${100 + (k % 30)}`,
    requisitionCodes: [`REQ-${100 + (k % 30)}`],
    salaryRange: k % 3 === 0 ? { max: 90000 + k * 100, min: 60000 + k * 100, currency: 'EUR', interval: 'per-year-salary' } : null,
    workplaceType: ['onsite', 'remote', 'hybrid'][k % 3],
    urls: { list: 'https://jobs.lever.co/example', show: `https://jobs.lever.co/example/${uid('9050', k)}`, apply: `https://jobs.lever.co/example/${uid('9050', k)}/apply` },
  });

  const requisition = (k, at) => ({
    id: uid('7e90', k),
    requisitionCode: `REQ-${100 + k}`,
    name: `Requisition ${k}`,
    backfill: k % 4 === 0,
    confidentiality: 'non-confidential',
    createdAt: at,
    updatedAt: at + HOUR,
    creator: userId(k % 20),
    compensationBand: { currency: 'EUR', interval: 'per-year-salary', min: 50000 + k * 1000, max: 80000 + k * 1000 },
    employmentStatus: k % 5 === 4 ? 'part-time' : 'full-time',
    headcountHired: k % 3,
    headcountInfinite: k === 7,
    headcountTotal: 3,
    hiringManager: userId((k + 3) % 20),
    owner: userId((k + 2) % 20),
    internalNotes: '',
    location: k % 2 ? 'Skopje' : 'Berlin',
    notes: '',
    postings: [uid('9050', k)],
    status: ['open', 'open', 'onHold', 'closed', 'draft'][k % 5],
    team: ['Platform', 'Data', 'Sales'][k % 3],
    department: k % 2 ? 'Engineering' : 'Revenue',
    offerIds: [],
    customFields: { cost_center: `CC-${k % 4}` },
  });

  const user = (k, at) => ({
    id: userId(k),
    name: `User ${k}`,
    username: `user${k}`,
    email: `user${k}@example.com`,
    accessRole: ['super admin', 'admin', 'team member', 'limited team member', 'interviewer'][k % 5],
    photo: null,
    createdAt: at,
    deactivatedAt: k >= 22 ? at + 100 * DAY : null,
    externalDirectoryId: k % 2 ? `ext-${k}` : null,
    linkedContactIds: [],
    jobTitle: k % 3 ? 'Recruiter' : 'Engineer',
    managerId: k ? userId(0) : null,
  });

  const offer = (opp, n) => ({
    id: uid('0ff0', Number(opp.id.slice(4, 8)) * 10 + n),
    createdAt: opp.updatedAt - 2 * HOUR,
    status: ['signed', 'sent', 'approved', 'draft', 'denied'][Number(opp.id.slice(4, 8)) % 5],
    creator: opp.owner,
    posting: uid('9050', Number(opp.id.slice(4, 8)) % 45),
    approved: true,
    approvedAt: opp.updatedAt - 90 * MIN,
    sentAt: opp.updatedAt - HOUR,
    sentDocument: { fileName: 'offer.pdf', uploadedAt: opp.updatedAt - HOUR, downloadUrl: 'https://api.lever.co/v1/offers/x/download' },
    signedDocument: null,
    fields: [{ text: 'Salary', identifier: 'salary_amount', value: 70000 }, { text: 'Start date', identifier: 'anticipated_start_date', value: opp.updatedAt + 30 * DAY }],
    signatures: { candidate: { role: 'candidate', name: opp.name, email: opp.emails[0], signed: false } },
  });

  const interview = (opp, n) => {
    const k = Number(opp.id.slice(4, 8));
    return {
      id: uid('1e70', k * 10 + n),
      panel: uid('9a00', k),
      subject: `Interview ${n + 1} with ${opp.name}`,
      note: '',
      interviewers: [{ id: userId((k + n) % 20), email: `user${(k + n) % 20}@example.com`, name: `User ${(k + n) % 20}`, feedbackTemplate: uid('fb70', 1), feedbackReminder: 'once' }],
      timezone: 'Europe/Skopje',
      createdAt: opp.updatedAt - 2 * DAY,
      date: opp.updatedAt - DAY + n * HOUR,
      duration: 45,
      location: n ? 'Zoom' : 'Office',
      feedbackTemplate: uid('fb70', 1),
      feedbackForms: n === 0 ? [uid('fbf0', k)] : [],
      feedbackReminder: 'once',
      user: opp.owner,
      stage: STAGES[5].id,
      canceledAt: k % 9 === 0 && n === 1 ? opp.updatedAt - 3 * HOUR : null,
      postings: [uid('9050', k % 45)],
      gcalEventUrl: null,
    };
  };

  const feedbackForm = (opp) => {
    const k = Number(opp.id.slice(4, 8));
    return {
      id: uid('fbf0', k),
      type: 'interview',
      text: 'Phone interview feedback',
      instructions: 'Rate the candidate.',
      fields: [{ type: 'score-system', text: 'Rating', required: true, value: ['4 - Strong Hire', '3 - Hire', '2 - No Hire'][k % 3] }],
      baseTemplateId: uid('fb70', 1),
      interview: uid('1e70', k * 10),
      panel: uid('9a00', k),
      user: userId(k % 20),
      createdAt: opp.updatedAt - DAY,
      updatedAt: opp.updatedAt - 20 * HOUR,
      completedAt: opp.updatedAt - 20 * HOUR,
      deletedAt: null,
    };
  };

  const build = () => {
    const opportunities = [];
    for (let k = 0; k < COUNTS.opportunities; k += 1) opportunities.push(opportunity(k, k < COUNTS.old ? BEFORE + k * HOUR : T0 + k * 6 * HOUR));
    data = {
      opportunities,
      postings: Array.from({ length: COUNTS.postings }, (_, k) => posting(k, T0 + k * DAY)),
      requisitions: Array.from({ length: COUNTS.requisitions }, (_, k) => requisition(k, T0 + k * DAY)),
      users: Array.from({ length: COUNTS.users }, (_, k) => user(k, BEFORE + k * DAY)),
      offers: {},
      interviews: {},
      feedback: {},
      tags: TAGS.slice(),
    };
    for (const opp of opportunities) {
      const k = Number(opp.id.slice(4, 8));
      if (k % 5 === 0) data.offers[opp.id] = [offer(opp, 0)];
      if (k % 3 === 0) {
        data.interviews[opp.id] = [interview(opp, 0), interview(opp, 1)];
        data.feedback[opp.id] = [feedbackForm(opp)];
      }
    }
  };
  build();

  const err = (status, code, message, headers) => ({ status, json: { code, message }, headers });
  const tokenOf = (offset) => Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
  const offsetOf = (token) => {
    try {
      return JSON.parse(Buffer.from(token, 'base64url').toString()).o;
    } catch (e) {
      return null;
    }
  };

  // One page of a list, as Lever answers it.
  const page = (req, rows) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return err(400, 'BadRequestError', 'limit must be between 1 and 100');
    const offset = req.query.has('offset') ? offsetOf(req.query.get('offset')) : 0;
    if (offset === null || offset === undefined) return err(400, 'BadRequestError', 'Invalid offset token');
    const out = rows.slice(offset, offset + limit);
    const hasNext = offset + limit < rows.length;
    return { json: hasNext ? { data: out, hasNext, next: tokenOf(offset + limit) } : { data: out, hasNext } };
  };

  const handler = (req) => {
    const expected = `Basic ${Buffer.from(`${API_KEY}:`).toString('base64')}`;
    if (req.headers.authorization !== expected) return err(401, 'UnauthorizedError', 'Invalid API key');
    const p = req.path.replace(/^\/v1/, '');
    if (p === '/opportunities') {
      // A rate limit answer on the second page of the first full read.
      if (req.query.has('offset')) {
        opportunityCalls += 1;
        if (opportunityCalls === 1) return err(429, 'TooManyRequestsError', 'Rate limit exceeded', { 'retry-after': '1' });
      }
      let rows = data.opportunities;
      if (req.query.has('updated_at_start')) {
        const from = Number(req.query.get('updated_at_start'));
        if (!Number.isFinite(from)) return err(400, 'BadRequestError', 'updated_at_start must be a timestamp in milliseconds');
        rows = rows.filter((o) => o.updatedAt >= from);
      }
      rows = rows.slice().sort((a, b) => b.createdAt - a.createdAt);
      return page(req, rows);
    }
    const sub = p.match(/^\/opportunities\/([^/]+)\/(offers|interviews|feedback)$/);
    if (sub) {
      if (!data.opportunities.some((o) => o.id === sub[1])) return err(404, 'NotFoundError', 'Opportunity not found');
      return page(req, data[sub[2]][sub[1]] || []);
    }
    if (p === '/postings') return page(req, data.postings);
    if (p === '/requisitions') return page(req, data.requisitions);
    if (p === '/users') return page(req, req.query.get('includeDeactivated') === 'true' ? data.users : data.users.filter((u) => !u.deactivatedAt));
    if (p === '/stages') return page(req, STAGES);
    if (p === '/archive_reasons') return page(req, REASONS);
    if (p === '/sources') return page(req, SOURCES.map((text, k) => ({ text, count: 40 - k })));
    if (p === '/tags') return page(req, data.tags.map((text, k) => ({ text, count: 25 - k })));
    return err(404, 'NotFoundError', 'Not found');
  };

  return {
    apiKey: API_KEY,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Three new opportunities (one with an offer), two changed ones, a new
    // posting, a new tag; a user deactivated.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) {
        const opp = opportunity(COUNTS.opportunities + k, now - (3 - k) * 10 * MIN);
        data.opportunities.push(opp);
        if (k === 0) data.offers[opp.id] = [offer(opp, 0)];
      }
      for (const k of [100, 150]) {
        const opp = data.opportunities[k];
        opp.stage = STAGES[7].id;
        opp.updatedAt = now - 5 * MIN;
      }
      data.postings.push(posting(COUNTS.postings, now - HOUR));
      data.users[3].deactivatedAt = now - HOUR;
      data.tags.push('Returning');
    },
  };
};

module.exports = { createLeverApi, ORIGIN };
