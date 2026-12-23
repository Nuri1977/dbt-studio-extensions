'use strict';
// Recorded Iterable API for the tests, written by hand in the shape of
// Iterable's own API reference (API Explorer and its raw specification);
// NOT captured from a real project.
//
// https://api.iterable.com (US) and https://api.eu.iterable.com (EU),
// signed in with an Api-Key header. This project is in the US data center,
// so the EU servers refuse its key. Campaigns, templates and journeys page
// with page and pageSize and answer nextPageUrl (a whole URL, there only
// while more pages follow); lists, channels and message types come whole.
// Templates are asked for by templateType. The data export
// (/api/export/data.json) takes dataTypeName, startDateTime (inclusive) and
// endDateTime (exclusive) as 'yyyy-MM-dd HH:mm:ss +00:00' and answers
// newline-delimited JSON (application/x-json-stream), one record a line,
// with times in the same format; users by profileUpdatedAt. Times
// elsewhere are epoch milliseconds (template times ISO text, as the
// specification says). Errors as { msg, code, params }, and one 429 (with
// Retry-After) on the way. Event times are relative to today.

const US = 'https://api.iterable.com';
const EU = 'https://api.eu.iterable.com';
const API_KEY = 'recorded-iterable-server-side-key';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const OFFSET = 7 * 60 * 1000;

const fail = (status, msg, code, headers) => ({ status, json: { msg, code, params: null }, ...(headers ? { headers } : {}) });
const exportTime = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')} +00:00`;
const parseExportTime = (text) => {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?: ([+-]\d{2}:\d{2}))?$/.exec(text || '');
  return m ? Date.parse(`${m[1]}T${m[2]}${m[3] || 'Z'}`) : NaN;
};

// Each exported event type: one every so many hours, back 40 days.
const EVERY = { emailSend: 1, emailOpen: 2, emailClick: 4, emailBounce: 24, emailUnSubscribe: 48, pushSend: 3, smsSend: 6, purchase: 8, customEvent: 2, user: 4 };

const createIterableApi = () => {
  const TODAY = Math.floor(Date.now() / DAY) * DAY;
  const T0 = Date.parse('2024-06-01T00:00:00Z');
  let data;
  let limited = false;
  let serial = 0;

  const user = (k) => (k % 5 === 0 ? { email: `person${k}@example.com` } : { email: `person${k}@example.com`, userId: `user-${k}` });

  const event = (type, k, at) => {
    serial += 1;
    const who = user(k % 500);
    const base = { createdAt: exportTime(at), ...who, campaignId: 100 + (k % 30), templateId: 500 + (k % 30), messageId: `${type}-${k}-${serial.toString(16)}`, messageTypeId: 10 + (k % 3), channelId: 1 + (k % 2), contentId: k % 4 ? 9000 + k : undefined, ...(k % 6 === 0 ? { recurringCampaignId: 77 } : {}) };
    if (type === 'emailOpen') return { ...base, ip: `10.0.${k % 255}.1`, userAgent: 'Mozilla/5.0', proxySource: k % 3 ? 'Apple' : null };
    if (type === 'emailClick') return { ...base, url: `https://example.com/p/${k % 20}`, hrefIndex: k % 4, ip: '10.0.0.2', userAgent: 'Mozilla/5.0' };
    if (type === 'emailBounce') return { ...base, recipientState: k % 2 ? 'HardBounce' : 'SoftBounce', diagnosticCode: '550 5.1.1 user unknown' };
    if (type === 'emailUnSubscribe') return { createdAt: base.createdAt, ...who, campaignId: base.campaignId, unsubSource: k % 2 ? 'EmailLink' : 'Complaint', channelIds: [1], emailListIds: [] };
    if (type === 'pushSend') return { ...base, platform: k % 2 ? 'APNS' : 'GCM' };
    if (type === 'smsSend') return { ...base, toPhoneNumber: `+1555000${String(k % 1000).padStart(4, '0')}`, fromPhoneNumberId: 3 };
    if (type === 'purchase') return { createdAt: base.createdAt, ...who, id: `order-${k}-${serial}`, total: 19.5 + (k % 7) * 10, items: [{ id: `sku-${k % 9}`, name: 'Thing', price: 19.5, quantity: 1 + (k % 2) }], campaignId: k % 3 ? base.campaignId : undefined, dataFields: { coupon: k % 4 ? null : 'XMAS' } };
    if (type === 'customEvent') return { createdAt: base.createdAt, ...who, eventName: ['viewedPage', 'addedToCart', 'searched'][k % 3], dataFields: { page: `/p/${k % 20}`, q: k % 3 === 2 ? 'boots' : undefined }, campaignId: k % 4 === 0 ? base.campaignId : undefined };
    return base;
  };

  const profile = (k, at) => ({ ...user(k), signupDate: exportTime(T0 + k * HOUR), profileUpdatedAt: exportTime(at), firstName: `Person ${k}`, plan: ['free', 'team', 'business'][k % 3], emailListIds: [1, 2].slice(0, 1 + (k % 2)) });

  const campaign = (k) => ({
    id: 100 + k,
    createdAt: T0 + k * HOUR,
    updatedAt: T0 + k * HOUR + DAY,
    startAt: k % 4 ? T0 + k * HOUR + 2 * HOUR : undefined,
    endedAt: k % 4 === 1 ? T0 + k * HOUR + 3 * HOUR : undefined,
    name: `Campaign ${k}`,
    templateId: 500 + k,
    messageMedium: ['Email', 'Push', 'SMS', 'InApp'][k % 4],
    createdByUserId: 'marketer@example.com',
    updatedByUserId: k % 2 ? 'marketer@example.com' : undefined,
    campaignState: ['Finished', 'Running', 'Draft', 'Archived', 'Recurring'][k % 5],
    type: k % 3 ? 'Blast' : 'Triggered',
    listIds: k % 3 ? [1, 2] : [],
    suppressionListIds: k % 7 === 0 ? [9] : [],
    sendSize: k % 3 ? 1000 + k : undefined,
    labels: k % 2 ? ['Newsletter'] : [],
    labelIds: k % 2 ? [4] : [],
    ...(k % 3 ? {} : { workflowId: 300 + (k % 10) }),
  });

  const build = () => {
    const events = {};
    for (const [type, every] of Object.entries(EVERY)) {
      const count = Math.floor((40 * 24) / every);
      events[type] = Array.from({ length: count }, (_, i) => (type === 'user' ? profile(i, TODAY - (i + 1) * every * HOUR + OFFSET) : event(type, i, TODAY - (i + 1) * every * HOUR + OFFSET)));
    }
    const types = { Base: 5, Blast: 40, Triggered: 25, Workflow: 30 };
    let t = 0;
    const templates = {};
    for (const [type, n] of Object.entries(types)) {
      templates[type] = Array.from({ length: n }, () => {
        t += 1;
        return { templateId: 500 + t, createdAt: new Date(T0 + t * DAY).toISOString(), updatedAt: new Date(T0 + t * DAY + HOUR).toISOString(), name: `${type} template ${t}`, creatorUserId: 'designer@example.com', messageTypeId: 10 + (t % 3), ...(type === 'Blast' || type === 'Triggered' ? { campaignId: 100 + t } : {}), ...(t % 9 === 0 ? { clientTemplateId: `client-${t}` } : {}) };
      });
    }
    data = {
      events,
      campaigns: Array.from({ length: 2350 }, (_, k) => campaign(k)),
      lists: Array.from({ length: 12 }, (_, k) => ({ id: k + 1, name: `List ${k + 1}`, createdAt: T0 + k * DAY, listType: ['Standard', 'Dynamic', 'Suppression', 'Internal'][k % 4], ...(k % 2 ? { description: `About list ${k + 1}` } : {}), ...(k % 4 === 2 ? { isGlobalSuppressionEnabled: k === 2 } : {}) })),
      templates,
      channels: [
        { id: 1, name: 'Marketing email', channelType: 'Marketing', messageMedium: 'Email' },
        { id: 2, name: 'Transactional email', channelType: 'Transactional', messageMedium: 'Email' },
        { id: 3, name: 'SMS', channelType: 'Marketing', messageMedium: 'SMS' },
        { id: 4, name: 'Push', channelType: 'Marketing', messageMedium: 'Push' },
      ],
      messageTypes: Array.from({ length: 6 }, (_, k) => ({ id: 10 + k, name: `Message type ${k}`, channelId: 1 + (k % 4), subscriptionPolicy: k % 2 ? 'OptIn' : 'OptOut', createdAt: T0 + k * DAY, updatedAt: T0 + (k + 1) * DAY, ...(k === 0 ? { frequencyCap: { days: 7, messages: 3 }, rateLimitPerMinute: 500 } : {}) })),
      journeys: Array.from({ length: 130 }, (_, k) => ({ id: 300 + k, name: `Journey ${k}`, description: k % 2 ? 'Onboarding' : '', journeyType: k % 4 ? 'Triggered' : 'Recurring', enabled: k % 5 !== 0, isArchived: k % 13 === 0, triggerEventNames: k % 4 ? ['signedUp'] : [], startTileId: 1, lifetimeLimit: k % 3 ? 1 : undefined, simultaneousLimit: 1, creatorUserId: 'marketer@example.com', createdAt: T0 + k * DAY, updatedAt: T0 + k * DAY + HOUR })),
    };
  };
  build();

  const paged = (req, origin, key, rows, countKey) => {
    if (!req.query.has('page') && !req.query.has('pageSize')) return { json: { [key]: rows } };
    const pageNo = Number(req.query.get('page') || 1);
    const size = Number(req.query.get('pageSize') || 20);
    if (!(Number.isInteger(pageNo) && pageNo >= 1 && Number.isInteger(size) && size >= 1 && size <= 1000)) return fail(400, 'page must be 1 or more and pageSize 1 to 1000', 'InvalidParameters');
    const out = { [key]: rows.slice((pageNo - 1) * size, pageNo * size), [countKey]: rows.length };
    const url = (n) => {
      const q = new URLSearchParams(req.query);
      q.set('page', String(n));
      return `${origin}${req.path}?${q.toString()}`;
    };
    if (pageNo * size < rows.length) out.nextPageUrl = url(pageNo + 1);
    if (pageNo > 1) out.previousPageUrl = url(pageNo - 1);
    return { json: out };
  };

  const handler = (origin) => (req) => {
    const key = req.headers['api-key'] || req.headers.api_key;
    if (key !== API_KEY || origin === EU) return fail(401, 'Invalid API key', 'BadApiKey');
    if (req.method !== 'GET') return fail(405, 'Method not allowed', 'GenericError');
    if (req.path === '/api/campaigns') return paged(req, origin, 'campaigns', data.campaigns, 'totalCampaignsCount');
    if (req.path === '/api/lists') return { json: { lists: data.lists } };
    if (req.path === '/api/channels') return { json: { channels: data.channels } };
    if (req.path === '/api/messageTypes') return { json: { messageTypes: data.messageTypes } };
    if (req.path === '/api/journeys') return paged(req, origin, 'journeys', data.journeys, 'totalJourneysCount');
    if (req.path === '/api/templates') {
      const type = req.query.get('templateType') || 'Base';
      if (!data.templates[type]) return fail(400, `Invalid templateType ${type}`, 'InvalidParameters');
      return paged(req, origin, 'templates', data.templates[type], 'totalTemplatesCount');
    }
    if (req.path === '/api/export/data.json') {
      const type = req.query.get('dataTypeName');
      if (!EVERY[type]) return fail(400, `Invalid dataTypeName ${type}`, 'InvalidParameters');
      const start = req.query.has('startDateTime') ? parseExportTime(req.query.get('startDateTime')) : -Infinity;
      const end = req.query.has('endDateTime') ? parseExportTime(req.query.get('endDateTime')) : Infinity;
      if (Number.isNaN(start) || Number.isNaN(end)) return fail(400, 'Dates must be yyyy-MM-dd HH:mm:ss [ZZ]', 'InvalidParameters');
      // The first click export is rate limited once.
      if (type === 'emailClick' && !limited) {
        limited = true;
        return fail(429, 'Rate limit exceeded', 'RateLimitExceeded', { 'retry-after': '1' });
      }
      const field = type === 'user' ? 'profileUpdatedAt' : 'createdAt';
      const rows = data.events[type].filter((r) => {
        const at = parseExportTime(r[field]);
        return at >= start && at < end;
      });
      return { text: rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''), headers: { 'content-type': 'application/x-json-stream' } };
    }
    return fail(404, 'Not found', 'NotFound');
  };

  return {
    apiKey: API_KEY,
    today: TODAY,
    every: EVERY,
    origins: { [US]: handler(US), [EU]: handler(EU) },
    us: handler(US),
    eu: handler(EU),
    // Two new events of each type and an open that reached Iterable late
    // (made 10 hours before today began); three older users updated now; a
    // new campaign.
    advance: () => {
      const now = Date.now();
      for (const type of Object.keys(EVERY)) {
        if (type === 'user') continue; // eslint-disable-line no-continue
        for (let k = 0; k < 2; k += 1) data.events[type].push(event(type, 10000 + k, now - (2 - k) * 60 * 1000));
      }
      data.events.emailOpen.push(event('emailOpen', 20000, TODAY - 10 * HOUR + 30 * 1000));
      for (const i of [20, 40, 60]) data.events.user[i].profileUpdatedAt = exportTime(now - 60 * 1000);
      data.campaigns.push(campaign(2350));
    },
  };
};

module.exports = { createIterableApi, US, EU };
