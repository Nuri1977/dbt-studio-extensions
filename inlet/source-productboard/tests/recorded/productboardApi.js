'use strict';
// Recorded Productboard REST API (v2) for the tests, written by hand in the
// shape of Productboard's own API reference (developer.productboard.com);
// NOT captured from a real workspace. Every name, address and text in it is
// made up.
//
// https://api.productboard.com/v2, signed in with "Authorization: Bearer
// <token>". Lists answer { data: [...], links: { next } }: next is a URL
// with an opaque pageCursor (and, on GET lists, the request's own query),
// null on the last page. A search (POST /v2/entities/search) takes its
// filter in a JSON body, { data: { filter: { type: [one type], updatedAt:
// { from, to } } } }, and its next page is the same POST with the cursor in
// the query; a cursor is only good for the filter it was made for. Entities
// carry their relationships inline ({ data: [{ type, target }], links }).
// Notes take createdFrom/createdTo/updatedFrom/updatedTo (inclusive) and
// come newest first; members leave out disabled and invited members unless
// asked (includeDisabled, includeInvitationPending). Errors as { id, errors:
// [{ code, title, detail }] }, and one 429 on the way with Retry-After.

const crypto = require('node:crypto');

const ORIGIN = 'https://api.productboard.com';
const TOKEN = 'recorded-productboard-api-token';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const PAGE = 100; // entities and notes per page (the reference gives no size)
const SMALL_PAGE = 20; // members, teams and team members per page

const ts = (t) => new Date(t).toISOString();
const uuid = (kind, k) => {
  const h = crypto.createHash('md5').update(`${kind}:${k}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const fail = (status, code, title, detail, headers) => ({ status, headers, json: { id: uuid('error', `${code}${detail}`), errors: [{ code, title, detail }] } });

// How many of each entity type, and the parent type of each.
const COUNTS = { product: 3, component: 15, feature: 260, subfeature: 140, initiative: 12, objective: 8, keyResult: 20, release: 18, releaseGroup: 3, user: 230, company: 60 };
const PARENT = { component: 'product', feature: 'component', subfeature: 'feature', keyResult: 'objective', release: 'releaseGroup', user: 'company' };
const WITH_STATUS = ['feature', 'subfeature', 'initiative', 'objective', 'keyResult'];
const STATUSES = [['New idea', 'b1'], ['Candidate', 'b2'], ['Planned', 'b3'], ['In progress', 'b4'], ['Released', 'b5']];

const createProductboardApi = () => {
  let data;
  let calls = 0;

  const self = (kind, id) => `${ORIGIN}/v2/${kind}/${id}`;
  const ref = (type, id) => ({ id, type, links: { self: self('entities', id), html: `https://acme.productboard.com/entity-detail/${id}` } });

  const entity = (type, k, updated) => {
    const id = uuid(type, k);
    const fields = { name: `${type} ${k}` };
    if (k % 3) fields.description = `<p>About ${type} ${k}.</p>`;
    if (WITH_STATUS.includes(type)) {
      const [name, key] = STATUSES[k % STATUSES.length];
      fields.status = { id: uuid('status', key), name };
      fields.owner = { id: uuid('member', k % 40), email: `member${k % 40}@example.com` };
      fields.workProgress = { value: (k * 7) % 101, mode: k % 2 ? 'calculated' : 'manual' };
      fields.health = { id: uuid('health', `${type}${k}`), mode: 'manual', status: ['notSet', 'onTrack', 'atRisk', 'offTrack'][k % 4], lastUpdatedAt: ts(updated), comment: null, previousStatus: null, createdBy: { id: uuid('member', 0) } };
    }
    if (['feature', 'initiative', 'release'].includes(type) && k % 4 !== 1) fields.timeframe = { startDate: '2026-01-01', endDate: k % 2 ? '2026-03-31' : '2026-06-30', granularity: k % 2 ? 'quarter' : 'month' };
    if (type === 'feature' && k % 5 === 0) fields.teams = [{ id: uuid('team', k % 6), name: `Team ${k % 6}` }];
    if (type === 'feature') fields[uuid('customField', 'score')] = (k * 13) % 100;
    if (type === 'user') fields.email = `customer${k}@example.com`;
    if (type === 'company') fields.domain = `company${k}.example.com`;
    fields.archived = k % 25 === 7;
    const rels = [];
    if (PARENT[type]) rels.push({ type: 'parent', target: ref(PARENT[type], uuid(PARENT[type], k % COUNTS[PARENT[type]])) });
    if (type === 'feature' && k % 10 === 0) rels.unshift({ type: 'link', target: ref('initiative', uuid('initiative', k % COUNTS.initiative)) });
    if (type === 'feature' && k % 30 === 3) rels.push({ type: 'isBlockedBy', target: ref('feature', uuid('feature', k + 1)) });
    return {
      id,
      type,
      fields,
      relationships: { data: rels, links: { next: null } },
      metadata: type === 'company' && k % 2 ? { source: { system: 'sfdc', recordId: `A-${k}`, url: null } } : undefined,
      links: { self: self('entities', id), html: `https://acme.productboard.com/entity-detail/${id}` },
      createdAt: ts(updated - 40 * DAY),
      updatedAt: ts(updated),
    };
  };

  const note = (k, created, updated) => {
    const id = uuid('note', k);
    const conversation = k % 6 === 0;
    const customerType = k % 3 === 0 ? 'company' : 'user';
    const rels = [];
    if (k % 5) rels.push({ type: 'customer', target: ref(customerType, uuid(customerType, k % COUNTS[customerType])) });
    if (k % 4 === 0) rels.push({ type: 'link', target: ref('feature', uuid('feature', k % COUNTS.feature)) });
    return {
      id,
      type: conversation ? 'conversationNote' : 'textNote',
      fields: {
        name: `Feedback ${k}`,
        content: conversation
          ? [{ externalId: `m${k}-1`, authorName: 'A customer', authorType: 'customer', content: `<p>Question ${k}</p>`, timestamp: ts(created) }, { externalId: `m${k}-2`, authorName: 'Support', authorType: 'agent', content: '<p>Thanks, noted.</p>', timestamp: ts(created + MINUTE) }]
          : `<p>It would help if ${k} could be exported.</p>`,
        tags: k % 2 ? [{ name: 'export' }, { name: k % 4 === 1 ? 'mobile' : 'web' }] : [],
        owner: { id: uuid('member', k % 40), email: `member${k % 40}@example.com` },
        creator: { id: uuid('member', (k + 1) % 40), email: `member${(k + 1) % 40}@example.com` },
        source: { id: null, origin: k % 7 === 0 ? 'intercom' : 'productboard', recordId: k % 7 === 0 ? `conv-${k}` : null, url: null },
        processed: k % 3 === 1,
        archived: k % 50 === 9,
        createdAt: ts(created),
        updatedAt: ts(updated),
      },
      relationships: { data: rels, links: { next: null } },
      metadata: { source: { system: k % 7 === 0 ? 'intercom' : null, recordId: k % 7 === 0 ? `conv-${k}` : null, url: null } },
      links: { self: self('notes', id), html: `https://acme.productboard.com/inbox/notes/${id}` },
      createdAt: ts(created),
      updatedAt: ts(updated),
    };
  };

  const member = (k) => ({
    id: uuid('member', k),
    type: 'member',
    fields: {
      name: `Member ${k}`,
      username: `member${k}`,
      email: `member${k}@example.com`,
      role: ['admin', 'maker', 'maker', 'viewer', 'contributor'][k % 5],
      disabled: k % 13 === 12,
      invitationPending: k % 17 === 16,
      teams: k % 3 ? [{ id: uuid('team', k % 6), name: `Team ${k % 6}`, links: { self: self('teams', uuid('team', k % 6)) } }] : [],
    },
    links: { self: self('members', uuid('member', k)), html: `https://acme.productboard.com/settings/members/${k}` },
  });

  const build = () => {
    const entities = [];
    for (const [type, count] of Object.entries(COUNTS)) {
      for (let k = 0; k < count; k += 1) {
        // The first 10 of each type were last changed in 2024; the others
        // every 2 days (features and users every 2 hours) from 2025 on.
        const step = type === 'feature' || type === 'user' || type === 'subfeature' ? 2 * HOUR : 2 * DAY;
        entities.push(entity(type, k, k < 10 && count > 10 ? T0 - (20 - k) * DAY : T0 + k * step + HOUR));
      }
    }
    // Notes: 900, the first 100 in 2024, then one every 6 hours; every
    // tenth note updated a day after it was made.
    const notes = Array.from({ length: 900 }, (_, k) => {
      const created = k < 100 ? T0 - (120 - k) * DAY : T0 + (k - 100) * 6 * HOUR;
      return note(k, created, created + (k % 10 === 0 ? DAY : 0));
    });
    const members = Array.from({ length: 48 }, (_, k) => member(k));
    const teams = Array.from({ length: 6 }, (_, k) => ({
      id: uuid('team', k),
      type: 'team',
      fields: { name: `Team ${k}`, handle: `team-${k}`, description: k % 2 ? `The ${k} team` : null, avatarUrl: null },
      createdAt: ts(T0 - (30 - k) * DAY),
      updatedAt: ts(T0 + k * DAY),
      links: { self: self('teams', uuid('team', k)), members: `${self('teams', uuid('team', k))}/members`, html: `https://acme.productboard.com/settings/teams/${k}` },
    }));
    data = { entities, notes, members, teams };
  };
  build();

  const teamMembers = (teamId) => {
    const k = data.teams.findIndex((t) => t.id === teamId);
    if (k < 0) return null;
    // Newest membership first.
    return data.members.filter((m) => (m.fields.teams || []).some((t) => t.id === teamId)).map((m) => ({ id: m.id, type: 'member', fields: { name: m.fields.name, email: m.fields.email }, links: { self: m.links.self } })).reverse();
  };

  // A cursor: the offset and a fingerprint of what was asked, so that a
  // cursor sent with another filter is refused.
  const cursorFor = (offset, key) => Buffer.from(JSON.stringify({ o: offset, k: crypto.createHash('md5').update(key).digest('hex').slice(0, 10) })).toString('base64url');
  const page = (req, rows, size, key, keepQuery) => {
    let offset = 0;
    const cursor = req.query.get('pageCursor');
    if (cursor) {
      let parsed;
      try {
        parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString());
      } catch (error) {
        parsed = null;
      }
      if (!parsed || parsed.k !== crypto.createHash('md5').update(key).digest('hex').slice(0, 10)) return fail(400, 'request.invalid', 'Invalid request', 'The pageCursor is not valid for this request.');
      offset = parsed.o;
    }
    const slice = rows.slice(offset, offset + size);
    let next = null;
    if (offset + size < rows.length) {
      const q = keepQuery ? new URLSearchParams(req.query) : new URLSearchParams();
      q.set('pageCursor', cursorFor(offset + size, key));
      next = `${ORIGIN}${req.path}?${q.toString()}`;
    }
    return { json: { data: slice, links: { next } } };
  };

  const time = (v) => (v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) ? Date.parse(v) : NaN);

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'unauthorized', 'Unauthorized', 'The access token is invalid or has been revoked.');
    calls += 1;
    if (calls === 7) return fail(429, 'rate_limit.exceeded', 'Too Many Requests', 'Rate limit exceeded. Retry after the time in the Retry-After header.', { 'retry-after': '1', 'x-ratelimit-limit': '50', 'x-ratelimit-remaining': '0' });
    const p = req.path.replace(/^\/v2/, '');
    if (p === '/entities/configurations' && req.method === 'GET') {
      return { json: { data: Object.keys(COUNTS).map((type) => ({ type, fields: { name: { id: 'name', name: 'Name', path: '/fields/name', schema: { type: 'string' } } }, relationships: {}, filters: [], links: { self: `${ORIGIN}/v2/entities/configurations/${type}` } })), links: { next: null } } };
    }
    if (p === '/entities/search') {
      if (req.method !== 'POST') return fail(405, 'method.not_allowed', 'Method Not Allowed', 'Use POST.');
      const filter = req.body && req.body.data && req.body.data.filter;
      if (!filter || !Array.isArray(filter.type) || filter.type.length !== 1) return fail(400, 'request.invalid', 'Invalid request', 'Search one entity type at a time: data.filter.type must hold one type.');
      const [type] = filter.type;
      if (!COUNTS[type]) return fail(400, 'request.invalid', 'Invalid request', `Unknown entity type: ${type}`);
      let rows = data.entities.filter((e) => e.type === type);
      if (filter.updatedAt) {
        const from = filter.updatedAt.from === undefined ? -Infinity : time(filter.updatedAt.from);
        const to = filter.updatedAt.to === undefined ? Infinity : time(filter.updatedAt.to);
        if (Number.isNaN(from) || Number.isNaN(to)) return fail(400, 'request.invalid', 'Invalid request', 'updatedAt.from and updatedAt.to must be date-times.');
        rows = rows.filter((e) => Date.parse(e.updatedAt) >= from && Date.parse(e.updatedAt) <= to);
      }
      return page(req, rows, PAGE, JSON.stringify(filter), false);
    }
    if (req.method !== 'GET') return fail(405, 'method.not_allowed', 'Method Not Allowed', 'Use GET.');
    if (p === '/notes') {
      const bounds = {};
      for (const k of ['createdFrom', 'createdTo', 'updatedFrom', 'updatedTo']) {
        if (!req.query.has(k)) continue; // eslint-disable-line no-continue
        bounds[k] = time(req.query.get(k));
        if (Number.isNaN(bounds[k])) return fail(400, 'request.invalid', 'Invalid request', `${k} must be an ISO 8601 date-time.`);
      }
      if (bounds.updatedFrom > bounds.updatedTo || bounds.createdFrom > bounds.createdTo) return fail(400, 'request.invalid', 'Invalid request', 'A From value is later than its To value.');
      const rows = data.notes
        .filter((n) => (bounds.updatedFrom === undefined || Date.parse(n.updatedAt) >= bounds.updatedFrom) && (bounds.updatedTo === undefined || Date.parse(n.updatedAt) <= bounds.updatedTo))
        .filter((n) => (bounds.createdFrom === undefined || Date.parse(n.createdAt) >= bounds.createdFrom) && (bounds.createdTo === undefined || Date.parse(n.createdAt) <= bounds.createdTo))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
      const q = new URLSearchParams(req.query);
      q.delete('pageCursor');
      return page(req, rows, PAGE, `notes?${q.toString()}`, true);
    }
    if (p === '/members') {
      const rows = data.members.filter((m) => (req.query.get('includeDisabled') === 'true' || !m.fields.disabled) && (req.query.get('includeInvitationPending') === 'true' || !m.fields.invitationPending));
      const q = new URLSearchParams(req.query);
      q.delete('pageCursor');
      return page(req, rows, SMALL_PAGE, `members?${q.toString()}`, true);
    }
    if (p === '/teams') return page(req, data.teams.slice().reverse(), SMALL_PAGE, 'teams', true);
    const m = /^\/teams\/([^/]+)\/members$/.exec(p);
    if (m) {
      const rows = teamMembers(m[1]);
      if (!rows) return fail(404, 'resource.not_found', 'Not Found', `Team ${m[1]} was not found.`);
      return page(req, rows, SMALL_PAGE, `team ${m[1]}`, true);
    }
    return fail(404, 'resource.not_found', 'Not Found', `No route for ${req.method} ${req.path}.`);
  };

  const find = (type, k) => data.entities.find((e) => e.id === uuid(type, k));

  return {
    token: TOKEN,
    handler,
    data: () => data,
    uuid,
    // Three new features and two changed ones, a new user, a changed
    // company, four new notes and two changed ones, a new member in team 1.
    advance: () => {
      const now = Date.now();
      for (let j = 0; j < 3; j += 1) data.entities.push(entity('feature', COUNTS.feature + j, now - (3 - j) * HOUR));
      for (const k of [20, 21]) {
        const f = find('feature', k);
        f.fields.status = { id: uuid('status', 'b5'), name: 'Released' };
        f.updatedAt = ts(now - 30 * MINUTE);
      }
      data.entities.push(entity('user', COUNTS.user, now - 2 * HOUR));
      const c = find('company', 30);
      c.fields.name = 'Company 30 (renamed)';
      c.updatedAt = ts(now - 20 * MINUTE);
      for (let j = 0; j < 4; j += 1) data.notes.push(note(900 + j, now - (4 - j) * HOUR, now - (4 - j) * HOUR));
      for (const k of [150, 151]) {
        const n = data.notes[k];
        n.fields.processed = true;
        n.updatedAt = ts(now - 15 * MINUTE);
        n.fields.updatedAt = n.updatedAt;
      }
      const added = member(48);
      added.fields.teams = [{ id: uuid('team', 1), name: 'Team 1', links: { self: self('teams', uuid('team', 1)) } }];
      data.members.push(added);
    },
  };
};

module.exports = { createProductboardApi, ORIGIN, T0, COUNTS };
