'use strict';
// Recorded Vitally REST API for the tests, written by hand in the shape of
// Vitally's API reference (docs.vitally.io); NOT captured from a real
// workspace. Every name in it is made up.
//
// Basic auth with the API key as the user name and no password, at
// https://<subdomain>.rest.vitally.io/resources. Lists take limit (at most
// 100) and from (a cursor) and answer { results, next }, next null on the
// last page. Accounts take status (active, churned or activeOrChurned).
// Errors are { error }; one 429 on the way.

const ORIGIN = 'https://acme.rest.vitally.io';
const KEY = 'sk_live_vitally_recorded';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createVitallyApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const base = (k, t) => ({ createdAt: iso(t), updatedAt: iso(t + DAY), archivedAt: null, traits: { plan: k % 2 ? 'pro' : 'team' } });
  const accounts = Array.from({ length: 140 }, (_, k) => ({ id: `acc-${k}`, externalId: `ext-${k}`, name: `Customer ${k}`, organizationId: `org-${k % 10}`, accountOwnerId: 'adm-0', csmId: `adm-${k % 2}`, healthScore: (k % 10) + 0.5, mrr: 100 * (k + 1), nextRenewalDate: iso(MIDNIGHT + (k + 1) * DAY), churnedAt: k % 20 === 7 ? iso(MIDNIGHT - 5 * DAY) : null, firstSeenTimestamp: iso(MIDNIGHT - 300 * DAY), lastSeenTimestamp: iso(MIDNIGHT - k * HOUR), usersCount: 3, npsScore: 40, npsPromoterCount: 2, npsPassiveCount: 1, npsDetractorCount: 0, segments: [{ id: 'seg-1', name: 'Enterprise' }], keyRoles: [], ...base(k, MIDNIGHT - (200 - k) * DAY) }));
  const organizations = Array.from({ length: 10 }, (_, k) => ({ id: `org-${k}`, externalId: `org-ext-${k}`, name: `Group ${k}`, healthScore: 7, mrr: 1400, nextRenewalDate: null, churnedAt: null, accountOwnerId: 'adm-0', segments: [], ...base(k, MIDNIGHT - 300 * DAY) }));
  const users = Array.from({ length: 210 }, (_, k) => ({ id: `usr-${k}`, externalId: `u-${k}`, name: `Person ${k}`, email: `person${k}@customer.example`, accounts: [{ id: `acc-${k % 140}` }], organizations: [], firstKnown: iso(MIDNIGHT - 100 * DAY), lastSeenTimestamp: iso(MIDNIGHT - k * HOUR), npsLastScore: k % 11, npsLastRespondedAt: iso(MIDNIGHT - 20 * DAY), unsubscribedFromConversations: false, segments: [], ...base(k, MIDNIGHT - 100 * DAY) }));
  const admins = Array.from({ length: 3 }, (_, k) => ({ id: `adm-${k}`, name: `CSM ${k}`, email: `csm${k}@vendor.example`, licenseStatus: k === 2 ? 'deactivated' : 'active' }));
  const note = (k) => ({ id: `note-${k}`, externalId: null, accountId: `acc-${k % 140}`, organizationId: null, authorId: 'adm-1', categoryId: 'cat-1', subject: `Check-in ${k}`, note: '<p>Went well</p>', noteDate: iso(MIDNIGHT - (60 - k) * DAY), tags: ['qbr'], ...base(k, MIDNIGHT - (60 - k) * DAY) });
  const notes = Array.from({ length: 60 }, (_, k) => note(k));
  const tasks = Array.from({ length: 25 }, (_, k) => ({ id: `task-${k}`, externalId: null, name: `Follow up ${k}`, description: 'Call them', accountId: `acc-${k}`, organizationId: null, assignedToId: 'adm-0', categoryId: null, dueDate: new Date(MIDNIGHT + k * DAY).toISOString().slice(0, 10), completedAt: k % 3 ? null : iso(MIDNIGHT - DAY), completedById: k % 3 ? null : 'adm-0', tags: [], ...base(k, MIDNIGHT - 30 * DAY) }));
  const conversations = Array.from({ length: 8 }, (_, k) => ({ id: `conv-${k}`, externalId: `mail-${k}`, subject: `Renewal ${k}`, ...base(k, MIDNIGHT - 15 * DAY) }));
  const nps = Array.from({ length: 30 }, (_, k) => ({ id: `nps-${k}`, externalId: null, userId: `usr-${k}`, score: k % 11, feedback: k % 2 ? 'Great' : null, respondedAt: iso(MIDNIGHT - k * DAY), dismissedAt: null, ...base(k, MIDNIGHT - k * DAY) }));

  const list = (req, rows) => {
    const size = Number(req.query.get('limit') || 20);
    if (size > 100) return { status: 400, json: { error: 'limit must be 100 or less' } };
    const from = req.query.get('from') ? Number(Buffer.from(req.query.get('from'), 'base64').toString()) : 0;
    const more = from + size < rows.length;
    return { json: { results: rows.slice(from, from + size), next: more ? Buffer.from(String(from + size)).toString('base64') : null } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`) return { status: 401, json: { error: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    if (req.path === '/resources/accounts') {
      const status = req.query.get('status') || 'active';
      return list(req, accounts.filter((a) => status === 'activeOrChurned' || (status === 'churned') === Boolean(a.churnedAt)));
    }
    const route = { '/resources/organizations': organizations, '/resources/users': users, '/resources/admins': admins, '/resources/notes': notes, '/resources/tasks': tasks, '/resources/conversations': conversations, '/resources/npsResponses': nps }[req.path];
    if (route) return list(req, route);
    return { status: 404, json: { error: 'Not found' } };
  };

  return {
    key: KEY,
    handler,
    // A CSM writes a new note.
    advance: () => { notes.push(note(60)); },
  };
};

module.exports = { createVitallyApi, ORIGIN };
