'use strict';
// Recorded Outreach API for the tests, written by hand from Outreach's
// developer docs (developers.outreach.io: Getting started, Making requests,
// Common patterns, and the API reference's list endpoints) in the shape they
// document; not captured from a real org. It serves:
// - the token endpoint, POST https://api.outreach.io/oauth/token: client ID
//   and secret in the form, grant_type=refresh_token, a new refresh token with
//   every new access token (the old one refused afterwards), expires_in 7200;
// - the REST API v2 at https://api.outreach.io/api/v2 in JSON:API style:
//   { data: [{ type, id, attributes, relationships }], links: { first, next } },
//   to-one relationships as { data: { type, id } } (or null), to-many ones as
//   a links.related URL; cursor paging with page[size] (at most 1000) and the
//   links.next URL (page[after]); count=false; filter[updatedAt]=a..inf;
//   sort=updatedAt; errors as { errors: [{ id, title, detail }] }; the
//   application/vnd.api+json content type; and one 429 rateLimitExceeded
//   answer with Retry-After and the X-RateLimit headers.

const ORIGIN = 'https://api.outreach.io';
const CLIENT_ID = 'recorded-outreach-client';
const CLIENT_SECRET = 'recorded-outreach-secret';
const FIRST_REFRESH = 'recorded-outreach-refresh-0';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MIN = 60000;
const HOUR = 60 * MIN;
const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const VND = 'application/vnd.api+json';

const one = (type, id) => ({ data: id === null || id === undefined ? null : { type, id } });
const many = (type, id, rel) => ({ links: { related: `${ORIGIN}/api/v2/${rel}?filter%5B${type}%5D%5Bid%5D=${id}` } });

const createOutreachApi = () => {
  let data;
  let refresh;
  let access;
  let n = 0;
  let calls = 0;

  const prospect = (k, upd) => ({
    type: 'prospect',
    id: k + 1,
    attributes: {
      firstName: `First${k}`, lastName: `Last${k}`, name: `First${k} Last${k}`, title: k % 3 ? 'VP Sales' : 'Data Engineer', company: `Company ${k % 600}`, occupation: null,
      emails: [`p${k}@example.com`], workPhones: k % 2 ? ['+1 555 0100'] : [], mobilePhones: [], homePhones: [], otherPhones: [], voipPhones: [], tags: k % 5 ? [] : ['webinar'],
      addressCity: 'Seattle', addressState: 'WA', addressCountry: 'US', addressZip: '98101', timeZone: 'America/Los_Angeles', timeZoneIana: 'America/Los_Angeles',
      linkedInUrl: `https://www.linkedin.com/in/p${k}`, source: 'Inbound', externalSource: 'outreach-api', emailsOptStatus: 'opted_in', callsOptStatus: null,
      optedOut: k % 97 === 0, emailOptedOut: k % 97 === 0, callOptedOut: false, optedOutAt: k % 97 === 0 ? iso(T0 + k * MIN) : null,
      score: null, engagedScore: (k % 10) / 2, openCount: k % 7, clickCount: k % 3, replyCount: k % 2,
      addedAt: iso(T0 - 30 * 24 * HOUR + k * MIN), engagedAt: k % 4 ? null : iso(T0 + k * MIN), touchedAt: iso(T0 + k * MIN), availableAt: null, trashedAt: null,
      custom1: k % 2 ? `Tier ${k % 3}` : null, custom2: null, custom7: k % 10 === 0 ? 'Partner' : null,
      createdAt: iso(T0 - 30 * 24 * HOUR + k * MIN),
      // The first 100 were last changed before 2025.
      updatedAt: iso(upd || (k < 100 ? T0 - (100 - k) * HOUR : T0 + k * MIN)),
    },
    relationships: { account: one('account', (k % 600) + 1), owner: one('user', (k % 30) + 1), stage: one('stage', (k % 8) + 1), persona: one('persona', null), creator: one('user', 1), updater: one('user', 1), mailings: many('prospect', k + 1, 'mailings'), tasks: many('prospect', k + 1, 'tasks') },
    links: { self: `${ORIGIN}/api/v2/prospects/${k + 1}` },
  });
  const account = (k, upd) => ({
    type: 'account',
    id: k + 1,
    attributes: { name: `Company ${k}`, naturalName: `Company ${k}`, domain: `company${k}.example.com`, websiteUrl: `https://company${k}.example.com`, industry: ['Software', 'Retail', 'Finance'][k % 3], numberOfEmployees: 10 + k, linkedInEmployees: 8 + k, followers: k, buyerIntentScore: null, named: k % 4 === 0, naicsCodes: ['511210'], sicCodes: [], tags: [], locality: 'Seattle, WA', foundedAt: null, touchedAt: iso(T0 + k * 2 * MIN), custom1: k % 3 ? null : 'Enterprise', createdAt: iso(T0 - 60 * 24 * HOUR), updatedAt: iso(upd || T0 + k * 2 * MIN) },
    relationships: { owner: one('user', (k % 30) + 1), creator: one('user', 1), updater: one('user', 1), prospects: many('account', k + 1, 'prospects') },
  });
  const opportunity = (k, upd) => ({
    type: 'opportunity',
    id: k + 1,
    attributes: { name: `Deal ${k}`, amount: 1000 * (k % 20 + 1), amountPrecise: `${1000 * (k % 20 + 1)}.00`, currencyType: 'USD', closeDate: iso(T0 + (k % 90) * 24 * HOUR), probability: (k % 10) * 10, opportunityType: 'New Business', forecastCategory: null, tags: [], custom3: k % 2 ? 'Q1' : null, createdAt: iso(T0), updatedAt: iso(upd || T0 + k * 3 * MIN) },
    relationships: { account: one('account', (k % 600) + 1), owner: one('user', (k % 30) + 1), stage: one('stage', null), opportunityStage: one('opportunityStage', (k % 6) + 1), creator: one('user', 1), updater: one('user', 1) },
  });
  const sequence = (k) => ({
    type: 'sequence',
    id: k + 1,
    attributes: { name: `Sequence ${k}`, description: '', enabled: k % 5 !== 4, enabledAt: iso(T0), locked: false, sequenceType: 'interval', shareType: 'shared', scheduleIntervalType: 'calendar', sequenceStepCount: 3 + (k % 4), durationInDays: 14, finishOnReply: true, maxActivations: 150, throttlePaused: false, transactional: false, tags: [], deliverCount: 100 + k, openCount: 50 + k, clickCount: 5, replyCount: 3, bounceCount: 1, failureCount: 0, optOutCount: 0, automationPercentage: 0.5, lastUsedAt: iso(T0 + k * HOUR), createdAt: iso(T0 - 90 * 24 * HOUR), updatedAt: iso(T0 + k * HOUR) },
    relationships: { owner: one('user', (k % 30) + 1), ruleset: one('ruleset', 1), creator: one('user', 1), updater: one('user', 1), sequenceSteps: many('sequence', k + 1, 'sequenceSteps') },
  });
  const sequenceState = (k, upd) => ({
    type: 'sequenceState',
    id: k + 1,
    attributes: { state: ['active', 'finished', 'paused'][k % 3], stateChangedAt: iso(T0 + k * 4 * MIN), pauseReason: k % 3 === 2 ? 'ooto' : null, errorReason: null, activeAt: iso(T0 + k * 4 * MIN), callCompletedAt: null, repliedAt: k % 9 ? null : iso(T0 + k * 4 * MIN), scheduleCount: 1, deliverCount: k % 4, openCount: k % 3, clickCount: 0, replyCount: k % 9 ? 0 : 1, positiveReplyCount: 0, neutralReplyCount: 0, negativeReplyCount: 0, bounceCount: 0, failureCount: 0, optOutCount: 0, createdAt: iso(T0 + k * 4 * MIN), updatedAt: iso(upd || T0 + k * 4 * MIN) },
    relationships: { prospect: one('prospect', (k % 2500) + 1), sequence: one('sequence', (k % 25) + 1), sequenceStep: one('sequenceStep', (k % 75) + 1), account: one('account', (k % 600) + 1), opportunity: one('opportunity', null), mailbox: one('mailbox', (k % 30) + 1), creator: one('user', 1), batchItemCreator: one('batchItem', null) },
  });
  const mailing = (k, upd) => ({
    type: 'mailing',
    id: k + 1,
    attributes: { mailingType: k % 4 ? 'sequence' : 'single', state: k % 50 === 0 ? 'bounced' : 'delivered', stateChangedAt: iso(T0 + k * MIN), subject: `Quick question ${k}`, bodyText: `Hi First${k % 2500}, …`, bodyHtml: `<p>Hi First${k % 2500}, …</p>`, mailboxAddress: `rep${k % 30}@example.com`, messageId: `<m${k}@example.com>`, trackLinks: true, trackOpens: true, openCount: k % 4, clickCount: k % 2, retryCount: 0, scheduledAt: iso(T0 + k * MIN - 10 * MIN), deliveredAt: iso(T0 + k * MIN), openedAt: k % 4 ? iso(T0 + k * MIN + HOUR) : null, clickedAt: null, repliedAt: null, bouncedAt: k % 50 === 0 ? iso(T0 + k * MIN) : null, errorReason: null, createdAt: iso(T0 + k * MIN - 20 * MIN), updatedAt: iso(upd || T0 + k * MIN + 30000) },
    relationships: { prospect: one('prospect', (k % 2500) + 1), sequence: one('sequence', k % 4 ? (k % 25) + 1 : null), sequenceState: one('sequenceState', k % 4 ? (k % 1800) + 1 : null), sequenceStep: one('sequenceStep', null), mailbox: one('mailbox', (k % 30) + 1), user: one('user', (k % 30) + 1), template: one('template', null), task: one('task', null), opportunity: one('opportunity', null), followUpSequence: one('sequence', null), recipients: many('mailing', k + 1, 'recipients') },
  });
  const call = (k, upd) => ({
    type: 'call',
    id: k + 1,
    attributes: { direction: k % 6 ? 'outbound' : 'inbound', outcome: k % 3 ? 'Answered' : 'Not Answered', state: 'completed', stateChangedAt: iso(T0 + k * 5 * MIN), from: '+12065550100', to: `+1206555${String(k % 10000).padStart(4, '0')}`, note: k % 4 ? null : 'Left a voicemail', recordingUrl: null, voicemailRecordingUrl: null, shouldRecordCall: false, userCallType: 'bridge', externalVendor: null, vendorCallId: null, uid: `c-${k}`, sequenceAction: null, tags: [], dialedAt: iso(T0 + k * 5 * MIN), answeredAt: k % 3 ? iso(T0 + k * 5 * MIN + 20000) : null, completedAt: iso(T0 + k * 5 * MIN + 120000), returnedAt: null, createdAt: iso(T0 + k * 5 * MIN), updatedAt: iso(upd || T0 + k * 5 * MIN + 120000) },
    relationships: { prospect: one('prospect', (k % 2500) + 1), user: one('user', (k % 30) + 1), opportunity: one('opportunity', null), sequence: one('sequence', null), sequenceState: one('sequenceState', null), sequenceStep: one('sequenceStep', null), task: one('task', null), phoneNumber: one('phoneNumber', (k % 2500) + 1), callDisposition: one('callDisposition', (k % 4) + 1), callPurpose: one('callPurpose', null) },
  });
  const task = (k, upd, done) => ({
    type: 'task',
    id: k + 1,
    attributes: { action: ['email', 'call', 'action_item'][k % 3], taskType: k % 2 ? 'sequence_step_email' : 'manual', state: done ? 'complete' : 'incomplete', stateChangedAt: iso(upd || T0 + k * 6 * MIN), completed: !!done, completedAt: done ? iso(upd) : null, dueAt: iso(T0 + k * 6 * MIN + 24 * HOUR), scheduledAt: null, autoskipAt: null, note: null, opportunityAssociation: null, createdAt: iso(T0 + k * 6 * MIN), updatedAt: iso(upd || T0 + k * 6 * MIN) },
    relationships: { owner: one('user', (k % 30) + 1), prospect: one('prospect', (k % 2500) + 1), account: one('account', (k % 600) + 1), opportunity: one('opportunity', null), sequence: one('sequence', k % 2 ? (k % 25) + 1 : null), sequenceState: one('sequenceState', null), sequenceStep: one('sequenceStep', null), call: one('call', null), mailing: one('mailing', null), template: one('template', null), taskPriority: one('taskPriority', 2), taskPurpose: one('taskPurpose', null), taskDisposition: one('taskDisposition', null), completer: one('user', done ? 1 : null), creator: one('user', 1), subject: one(k % 5 ? 'prospect' : 'account', k % 5 ? (k % 2500) + 1 : (k % 600) + 1) },
  });
  const user = (k) => ({
    type: 'user',
    id: k + 1,
    attributes: { email: `rep${k}@example.com`, username: `rep${k}`, firstName: `Rep${k}`, lastName: 'Seller', name: `Rep${k} Seller`, title: 'Account Executive', locked: k === 29, jobRoleByName: 'AE', phoneNumber: null, userGuid: `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, currentSignInAt: iso(T0 + k * HOUR), lastSignInAt: iso(T0), createdAt: iso(T0 - 365 * 24 * HOUR), updatedAt: iso(T0 + k * HOUR) },
    relationships: { profile: one('profile', 1), role: one('role', (k % 3) + 1), mailbox: one('mailbox', k + 1), creator: one('user', 1), updater: one('user', 1) },
  });
  const stage = (k) => ({ type: 'stage', id: k + 1, attributes: { name: ['Cold', 'Approaching', 'Replied', 'Interested', 'Not Interested', 'Unresponsive', 'Do Not Contact', 'Bad Contact Info'][k], color: '#5951ff', order: k + 1, createdAt: iso(T0 - 365 * 24 * HOUR), updatedAt: iso(T0) }, relationships: { creator: one('user', 1), updater: one('user', 1) } });

  const build = () => {
    data = {
      prospects: Array.from({ length: 2500 }, (_, k) => prospect(k)),
      accounts: Array.from({ length: 600 }, (_, k) => account(k)),
      opportunities: Array.from({ length: 300 }, (_, k) => opportunity(k)),
      sequences: Array.from({ length: 25 }, (_, k) => sequence(k)),
      sequenceStates: Array.from({ length: 1800 }, (_, k) => sequenceState(k)),
      mailings: Array.from({ length: 3200 }, (_, k) => mailing(k)),
      calls: Array.from({ length: 900 }, (_, k) => call(k)),
      tasks: Array.from({ length: 1400 }, (_, k) => task(k)),
      users: Array.from({ length: 30 }, (_, k) => user(k)),
      stages: Array.from({ length: 8 }, (_, k) => stage(k)),
    };
    refresh = new Set([FIRST_REFRESH]);
    access = new Set();
    n = 0;
    calls = 0;
  };
  build();

  const oauthError = (error, description) => ({ status: 400, json: { error, error_description: description } });
  const token = (req) => {
    const b = req.body || {};
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed due to unknown client, no client authentication included, or unsupported authentication method.' } };
    if (b.grant_type !== 'refresh_token') return oauthError('unsupported_grant_type', 'The authorization grant type is not supported by the authorization server.');
    if (!refresh.has(b.refresh_token)) return oauthError('invalid_grant', 'The provided authorization grant is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.');
    refresh.delete(b.refresh_token);
    const next = `recorded-outreach-refresh-${n += 1}`;
    refresh.add(next);
    const accessToken = `outreach-access-${n}`;
    access.add(accessToken);
    return { json: { access_token: accessToken, token_type: 'bearer', expires_in: 7200, refresh_token: next, scope: 'accounts.read calls.read mailings.read opportunities.read prospects.read sequences.read sequenceStates.read stages.read tasks.read users.read', created_at: Math.floor(Date.now() / 1000) } };
  };

  const apiError = (status, id, title, detail, headers) => ({ status, headers: { 'content-type': VND, ...(headers || {}) }, json: { errors: [{ id, title, detail }] } });
  const rateHeaders = (remaining) => ({ 'x-ratelimit-limit': '10000', 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1) });

  const api = (req) => {
    const rest = req.path.replace(/^\/api\/v2\/?/, '');
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!access.has(bearer)) return apiError(401, 'unauthorized', 'Unauthorized Request', 'The access token is invalid or has expired.');
    if (!(req.headers['content-type'] || '').startsWith(VND)) return apiError(415, 'unsupportedMediaType', 'Unsupported Media Type', "Expected Content-Type header to be 'application/vnd.api+json'.");
    calls += 1;
    if (calls === 6) return apiError(429, 'rateLimitExceeded', 'Rate Limit Exceeded', 'You have exceeded your permitted rate limit of 10,000; please try again at 2025-01-01T00:00:00.', { 'retry-after': '1', ...rateHeaders(0) });
    const rows0 = data[rest];
    if (!rows0 || req.method !== 'GET') return apiError(404, 'resourceNotFound', 'Resource Not Found', `Could not find '${rest}'.`);
    const size = Number(req.query.get('page[size]') || 50);
    if (!(size >= 1 && size <= 1000)) return apiError(400, 'paginationInvalidValue', 'Invalid Pagination Value', 'page[size] must be between 1 and 1000.');
    let rows = rows0;
    const range = req.query.get('filter[updatedAt]');
    if (range) {
      const [from, to] = range.split('..');
      const lo = from === 'neginf' ? -Infinity : Date.parse(from);
      const hi = to === 'inf' ? Infinity : Date.parse(to);
      if (!Number.isFinite(lo) && lo !== -Infinity) return apiError(400, 'filterInvalidValue', 'Invalid Filter Value', `Could not parse '${range}' as a range.`);
      rows = rows.filter((r) => Date.parse(r.attributes.updatedAt) >= lo && Date.parse(r.attributes.updatedAt) <= hi);
    }
    const sort = req.query.get('sort');
    if (sort === 'updatedAt') rows = rows.slice().sort((a, b) => Date.parse(a.attributes.updatedAt) - Date.parse(b.attributes.updatedAt) || a.id - b.id);
    else if (sort) return apiError(400, 'sortInvalidValue', 'Invalid Sort Value', `Cannot sort by '${sort}'.`);
    else rows = rows.slice().sort((a, b) => a.id - b.id);
    const after = req.query.get('page[after]');
    const offset = after ? JSON.parse(Buffer.from(after, 'base64url').toString()).offset : 0;
    const page = rows.slice(offset, offset + size);
    const link = (extra) => {
      const q = new URLSearchParams(req.query);
      q.delete('page[after]');
      for (const [k, v] of Object.entries(extra)) q.set(k, v);
      return `${ORIGIN}/api/v2/${rest}?${q.toString()}`;
    };
    const links = { first: link({}) };
    if (offset + size < rows.length) links.next = link({ 'page[after]': Buffer.from(JSON.stringify({ offset: offset + size })).toString('base64url') });
    const out = { data: page, links };
    if (req.query.get('count') !== 'false') out.meta = { count: rows.length, count_truncated: false };
    return { headers: { 'content-type': VND, ...rateHeaders(10000 - calls) }, json: out };
  };

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/oauth/token') return token(req);
    if (req.path.startsWith('/api/v2')) return api(req);
    return { status: 404, json: { error: 'not_found' } };
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: FIRST_REFRESH,
    handler,
    data: () => data,
    reset: build,
    validRefreshTokens: () => [...refresh],
    // 3 new prospects and 2 changed, 1 new account, 1 changed opportunity,
    // 2 new sequence states, 3 new mailings, 1 new call, 2 tasks completed
    // and 1 new user.
    advance: () => {
      const now = Date.now() - 300000;
      for (let k = 0; k < 3; k += 1) data.prospects.push(prospect(2500 + k, now + k * 1000));
      for (const k of [150, 151]) Object.assign(data.prospects[k].attributes, { title: 'CTO', emailOptedOut: true, updatedAt: iso(now + 5000 + k) });
      data.accounts.push(account(600, now));
      Object.assign(data.opportunities[5].attributes, { probability: 90, amount: 25000, amountPrecise: '25000.00', updatedAt: iso(now + 1000) });
      for (let k = 0; k < 2; k += 1) data.sequenceStates.push(sequenceState(1800 + k, now + k * 1000));
      for (let k = 0; k < 3; k += 1) data.mailings.push(mailing(3200 + k, now + k * 1000));
      data.calls.push(call(900, now));
      for (const k of [10, 11]) data.tasks[k] = task(k, now + 2000 + k, true);
      data.users.push(user(30));
    },
  };
};

module.exports = { createOutreachApi, ORIGIN };
