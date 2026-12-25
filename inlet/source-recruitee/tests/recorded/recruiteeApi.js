'use strict';
// Recorded Recruitee API for the tests, written by hand in the shape of
// Recruitee's API reference (docs.recruitee.com); NOT captured from a real
// company. Every name in it is made up.
//
// Bearer personal API token on https://api.recruitee.com/c/<company id>.
// /offers and /departments answer { offers } and { departments } whole;
// /candidates takes limit, offset and updated_after and answers { candidates,
// generated_at }, each candidate with its placements (one per offer). Errors
// are { error: [...] }; one 429 on the way.

const ORIGIN = 'https://api.recruitee.com';
const TOKEN = 'recorded-recruitee-token';
const COMPANY = '48213';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createRecruiteeApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / (24 * HOUR)) * 24 * HOUR;
  const offers = Array.from({ length: 6 }, (_, k) => ({ id: 900 + k, title: `Offer ${k}`, slug: `offer-${k}`, status: k === 5 ? 'closed' : 'published', kind: k === 4 ? 'talent_pool' : 'job', department: ['Engineering', 'Design'][k % 2], department_id: 70 + (k % 2), location: 'Amsterdam', city: 'Amsterdam', country_code: 'NL', remote: k % 3 === 0, employment_type_code: 'fulltime', candidates_count: 40, hired_candidates_count: k, created_at: iso(MIDNIGHT - 300 * 24 * HOUR), updated_at: iso(MIDNIGHT - 5 * 24 * HOUR), published_at: iso(MIDNIGHT - 290 * 24 * HOUR), closed_at: k === 5 ? iso(MIDNIGHT - 10 * 24 * HOUR) : null }));
  // A candidate changed every 3 hours, the newest two hours before midnight;
  // every third one is in two offers.
  const candidate = (k, t) => ({ id: 50000 + k, name: `Candidate ${k}`, emails: [`c${k}@mail.example`], phones: [], source: 'careers_site', sources: ['careers_site'], tags: k % 10 ? [] : ['senior'], positive_ratings: k % 4, admin_id: null, created_at: iso(t - 30 * 24 * HOUR), updated_at: iso(t), last_message_at: null,
    placements: [{ id: 70000 + k * 2, candidate_id: 50000 + k, offer_id: 900 + (k % 6), stage_id: 300 + (k % 5), position: k, disqualify_reason: null, disqualified_at: null, hired_at: null, overall_evaluation: null, created_at: iso(t - 29 * 24 * HOUR) }]
      .concat(k % 3 ? [] : [{ id: 70000 + k * 2 + 1, candidate_id: 50000 + k, offer_id: 904, stage_id: 310, position: k, disqualify_reason: k % 6 ? null : 'not_a_fit', disqualified_at: k % 6 ? null : iso(t), hired_at: null, overall_evaluation: null, created_at: iso(t - 20 * 24 * HOUR) }]) });
  const candidates = Array.from({ length: 360 }, (_, k) => candidate(k, MIDNIGHT - 2 * HOUR - (359 - k) * 3 * HOUR));
  const departments = [{ id: 70, name: 'Engineering', offers_count: 3, status: 'active' }, { id: 71, name: 'Design', offers_count: 3, status: 'active' }];

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: ['Unauthorized'] } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: ['Too many requests'] } };
    const m = /^\/c\/(\d+)\/(offers|candidates|departments)$/.exec(req.path);
    if (!m || m[1] !== COMPANY) return { status: 404, json: { error: ['Not found'] } };
    if (m[2] === 'offers') return { json: { offers } };
    if (m[2] === 'departments') return { json: { departments } };
    const since = req.query.get('updated_after');
    if (since && Number.isNaN(Date.parse(since))) return { status: 400, json: { error: ['Invalid updated_after'] } };
    const rows = candidates.filter((c) => !since || c.updated_at >= since);
    const limit = Number(req.query.get('limit') || 60);
    const offset = Number(req.query.get('offset') || 0);
    return { json: { candidates: rows.slice(offset, offset + limit), generated_at: iso(Date.now()) } };
  };

  return { token: TOKEN, company: COMPANY, handler, advance: () => { const now = Date.now() - 60000; candidates.push(candidate(360, now)); Object.assign(candidates[355], { updated_at: iso(now + 1000) }); candidates[355].placements[0].hired_at = iso(now); } };
};

module.exports = { createRecruiteeApi, ORIGIN };
