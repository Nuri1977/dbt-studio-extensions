'use strict';
// Recorded Ashby API for the tests, written by hand in the shape of Ashby's
// API reference (developers.ashbyhq.com); NOT captured from a real account.
// Every name in it is made up.
//
// Basic auth with the API key as the user name and no password. Every call is
// a POST with a JSON body; lists take limit (at most 100) and cursor, and
// answer { success, results, moreDataAvailable, nextCursor }.
// application.list takes createdAfter (milliseconds). Errors are
// { success: false, errors: [...] }; one 429 on the way.

const ORIGIN = 'https://api.ashbyhq.com';
const KEY = 'ashby_recorded_key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createAshbyApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const jobs = Array.from({ length: 6 }, (_, k) => ({ id: `job-${k}`, title: ['Data Engineer', 'Analyst', 'Designer', 'Recruiter', 'Product Manager', 'SRE'][k], status: k === 5 ? 'Closed' : 'Open', confidential: false, employmentType: 'FullTime', locationId: `loc-${k % 2}`, departmentId: `dep-${k % 3}`, defaultInterviewPlanId: `plan-${k}`, interviewPlanIds: [`plan-${k}`], jobPostingIds: [`post-${k}`], customRequisitionId: `REQ-${100 + k}`, hiringTeam: [{ userId: 'user-0', role: 'Hiring Manager' }], openings: [], customFields: [], createdAt: iso(MIDNIGHT - 200 * DAY), updatedAt: iso(MIDNIGHT - 10 * DAY) }));
  const candidate = (k, t) => ({ id: `cand-${k}`, createdAt: iso(t), updatedAt: iso(t + HOUR), name: `Candidate ${k}`, primaryEmailAddress: { value: `candidate${k}@mail.example`, type: 'Personal', isPrimary: true }, emailAddresses: [{ value: `candidate${k}@mail.example`, type: 'Personal', isPrimary: true }], primaryPhoneNumber: k % 2 ? { value: `+1555000${k}`, type: 'Mobile', isPrimary: true } : null, phoneNumbers: [], socialLinks: [], tags: [], position: 'Engineer', company: 'Example Co', school: 'State University', applicationIds: [`app-${k}`], source: { id: 'src-0', title: 'LinkedIn' }, creditedToUser: { id: 'user-1' }, timezone: 'Europe/Berlin', location: { locationSummary: 'Berlin, Germany' }, profileUrl: `https://app.ashbyhq.com/candidates/cand-${k}`, customFields: [] });
  const application = (k, t) => ({ id: `app-${k}`, createdAt: iso(t), updatedAt: iso(t + HOUR), status: ['Active', 'Active', 'Archived', 'Hired', 'Lead'][k % 5], candidate: { id: `cand-${k}`, name: `Candidate ${k}` }, job: { id: `job-${k % 6}`, title: jobs[k % 6].title }, currentInterviewStage: { id: `stage-${k % 4}`, title: 'Phone screen', type: 'Active', orderInInterviewPlan: k % 4 }, source: { id: 'src-0', title: 'LinkedIn' }, archiveReason: k % 5 === 2 ? { id: 'ar-1', text: 'Not a fit', reasonType: 'RejectedByOrg' } : null, archivedAt: k % 5 === 2 ? iso(t + DAY) : null, creditedToUser: { id: 'user-1' }, hiringTeam: [], customFields: [] });
  // 180 applications (and their candidates), two a day over the last 90 days.
  const times = Array.from({ length: 180 }, (_, k) => MIDNIGHT - (89 - Math.floor(k / 2)) * DAY + (k % 2 ? 14 : 2) * HOUR);
  const candidates = times.map((t, k) => candidate(k, t));
  const applications = times.map((t, k) => application(k, t));
  const offers = Array.from({ length: 12 }, (_, k) => ({ id: `offer-${k}`, applicationId: `app-${k * 5 + 3}`, decidedAt: iso(MIDNIGHT - (30 - k) * DAY), acceptanceStatus: 'Accepted', offerStatus: 'OfferAccepted', latestVersion: { id: `ov-${k}`, startDate: new Date(MIDNIGHT + (20 + k) * DAY).toISOString().slice(0, 10), salary: { currencyCode: 'USD', value: 120000 + k * 1000 } } }));
  const users = Array.from({ length: 5 }, (_, k) => ({ id: `user-${k}`, firstName: `User${k}`, lastName: 'Example', email: `user${k}@company.example`, globalRole: k ? 'Interviewer' : 'Organization Admin', isEnabled: k !== 4, updatedAt: iso(MIDNIGHT - 20 * DAY) }));
  const departments = ['Engineering', 'Design', 'People'].map((name, k) => ({ id: `dep-${k}`, name, isArchived: false, parentId: null, createdAt: iso(MIDNIGHT - 300 * DAY), updatedAt: iso(MIDNIGHT - 300 * DAY) }));
  const locations = ['Berlin', 'Remote'].map((name, k) => ({ id: `loc-${k}`, name, isArchived: false, isRemote: k === 1, address: k ? null : { postalAddress: { addressLocality: 'Berlin', addressCountry: 'Germany' } }, parentLocationId: null, type: 'Location' }));
  const sources = ['LinkedIn', 'Referral', 'Careers page', 'Agency'].map((title, k) => ({ id: `src-${k}`, title, isArchived: k === 3, sourceType: { id: `st-${k}`, title: k === 1 ? 'Referral' : 'Inbound' } }));

  const list = (req, rows) => {
    const body = req.body || {};
    const size = Number(body.limit ?? 100);
    if (size > 100) return { json: { success: false, errors: ['limit must be 100 or less'] } };
    let kept = rows;
    if (body.createdAfter !== undefined) {
      if (typeof body.createdAfter !== 'number') return { json: { success: false, errors: ['createdAfter must be a number of milliseconds'] } };
      kept = kept.filter((r) => Date.parse(r.createdAt) > body.createdAfter);
    }
    const from = body.cursor ? Number(body.cursor.replace('c', '')) : 0;
    const more = from + size < kept.length;
    return { json: { success: true, results: kept.slice(from, from + size), moreDataAvailable: more, nextCursor: more ? `c${from + size}` : null } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`) return { status: 401, json: { success: false, errors: ['invalid_api_key'] } };
    if (req.method !== 'POST') return { status: 405, json: { success: false, errors: ['POST only'] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { success: false, errors: ['rate_limit_exceeded'] } };
    const route = { '/candidate.list': candidates, '/application.list': applications, '/job.list': jobs, '/offer.list': offers, '/user.list': users, '/department.list': departments, '/location.list': locations, '/source.list': sources }[req.path];
    if (req.path === '/apiKey.info') return { json: { success: true, results: { title: 'Warehouse sync', createdAt: iso(MIDNIGHT - 5 * DAY) } } };
    if (route) return list(req, route);
    return { status: 404, json: { success: false, errors: ['not_found'] } };
  };

  return {
    key: KEY,
    handler,
    // A new candidate applies.
    advance: () => {
      candidates.push(candidate(180, MIDNIGHT + 3 * HOUR));
      applications.push(application(180, MIDNIGHT + 3 * HOUR));
    },
  };
};

module.exports = { createAshbyApi, ORIGIN };
