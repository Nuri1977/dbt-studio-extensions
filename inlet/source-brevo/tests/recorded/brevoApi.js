'use strict';
// Recorded Brevo API v3 for the tests, written by hand in the shape of
// Brevo's own API reference; NOT captured from a real account.
//
// https://api.brevo.com/v3, signed in with the api-key header. Lists take
// limit and offset (each endpoint with its own default and most) and sort
// (asc or desc by creation; desc by default), and answer
// { <collection>: [...], count }. Contacts, deals and companies take
// modifiedSince (a UTC time; rows modified after it); companies page with
// page (from 1) instead of offset; CRM lists answer { items }. Transactional
// email events take startDate and endDate (days, at most 90 apart) and
// answer { events }, newest first unless sort=asc; with no dates, the last
// 30 days. Errors as { code, message }: 401 for a wrong key, 400 for a bad
// parameter, and one 429 on the way with the x-sib-ratelimit-* headers (no
// Retry-After).

const ORIGIN = 'https://api.brevo.com';
const API_KEY = 'xkeysib-recorded-brevo-api-key';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MIN = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const iso = (t) => new Date(t).toISOString();
const fail = (status, code, message) => ({ status, json: { code, message } });

const createBrevoApi = () => {
  let data;
  let calls = 0;
  let nextId;
  // Midnight UTC of the day the API was made: events are on whole days
  // before it.
  const today = Math.floor(Date.now() / DAY) * DAY;

  const contact = (k, modified) => ({
    id: k,
    email: k % 40 === 0 ? undefined : `person${k}@example.com`,
    emailBlacklisted: k % 25 === 0,
    smsBlacklisted: false,
    whatsappBlacklisted: false,
    createdAt: iso(modified - 10 * DAY),
    modifiedAt: iso(modified),
    listIds: [1 + (k % 5), ...(k % 3 ? [] : [7])],
    listUnsubscribed: k % 25 === 0 ? [2] : [],
    attributes: { FIRSTNAME: `First${k}`, LASTNAME: `Last${k}`, ...(k % 4 ? {} : { SMS: `+3361234${String(k).padStart(4, '0')}` }) },
  });

  const deal = (k, updated) => ({
    id: `6292${String(k).padStart(4, '0')}a0b1c2d3e4f5a6b7`,
    attributes: { deal_name: `Deal ${k}`, deal_owner: `62a5bc${k % 3}`, deal_stage: `stage-${1 + (k % 4)}`, pipeline: k % 5 ? 'pipe-main' : 'pipe-partners', amount: 1000 + k * 25.5, number_of_activities: k % 6, number_of_contacts: 1 + (k % 2), created_at: iso(updated - 20 * DAY), stage_updated_at: iso(updated - DAY), last_activity_date: k % 2 ? iso(updated - 2 * DAY) : undefined, last_updated_date: iso(updated), custom_score: k % 10 },
    linkedContactsIds: [k, k + 1],
    linkedCompaniesIds: k % 3 ? [`c${k % 60}`] : [],
  });

  const company = (k, updated) => ({
    id: `c${k}`,
    attributes: { name: `Company ${k}`, domain: `company${k}.example.com`, owner: `62a5bc${k % 3}`, phone_number: k % 2 ? `+3312345${k}` : null, revenue: k * 1000, number_of_contacts: k % 9, created_at: iso(updated - 30 * DAY), owner_assign_date: iso(updated - 29 * DAY), last_updated_at: iso(updated) },
    linkedContactsIds: [k],
    linkedDealsIds: [],
  });

  const event = (t, j) => {
    const kinds = ['requests', 'delivered', 'opened', 'clicks', 'softBounces', 'delivered', 'opened', 'unsubscribed', 'hardBounces', 'requests'];
    const kind = kinds[j % kinds.length];
    return {
      email: `person${j % 300}@example.com`,
      date: iso(t),
      subject: `Your order ${Math.floor(j / 10)}`,
      messageId: `<20250101.${Math.floor(j / 10)}@smtp-relay.mailin.fr>`,
      event: kind,
      tag: j % 3 ? 'orders' : 'receipts',
      from: 'shop@example.com',
      ...(j % 4 === 0 ? { templateId: 3 } : {}),
      ...(kind === 'softBounces' || kind === 'hardBounces' ? { reason: 'mailbox full' } : {}),
      ...(kind === 'opened' || kind === 'clicks' ? { ip: '203.0.113.7' } : {}),
      ...(kind === 'clicks' ? { link: `https://example.com/item/${j % 7}` } : {}),
    };
  };

  const build = () => {
    // Contacts: 50 last modified in 2024, then one every 6 hours.
    const contacts = Array.from({ length: 1250 }, (_, i) => contact(i + 1, i < 50 ? Date.parse('2024-05-01T00:00:00Z') + i * DAY : T0 + (i - 50) * 6 * HOUR + 7 * MIN));
    const lists = Array.from({ length: 60 }, (_, k) => ({ id: k + 1, name: `List ${k + 1}`, totalBlacklisted: 0, totalSubscribers: 0, uniqueSubscribers: 100 + k, folderId: 1 + (k % 4) }));
    const folders = Array.from({ length: 4 }, (_, k) => ({ id: k + 1, name: `Folder ${k + 1}`, totalBlacklisted: 0, totalSubscribers: 0, uniqueSubscribers: 400 + k }));
    const emailCampaigns = Array.from({ length: 120 }, (_, k) => {
      const created = T0 + k * 2 * DAY;
      const sent = k < 110;
      const stats = { appleMppOpens: k % 5, clickers: 20 + k, complaints: k % 2, delivered: 980 + k, hardBounces: k % 3, opensRate: 31.5 + (k % 10), sent: 1000 + k, softBounces: k % 4, trackableViews: 300 + k, uniqueClicks: 25 + k, uniqueViews: 310 + k, unsubscriptions: k % 6, viewed: 400 + k };
      return { id: k + 1, name: `Campaign ${k + 1}`, subject: `News ${k + 1}`, previewText: k % 2 ? 'Read on' : undefined, type: 'classic', status: sent ? 'sent' : 'draft', scheduledAt: sent ? iso(created + DAY) : '', sentDate: sent ? iso(created + DAY + 5 * MIN) : undefined, testSent: k % 3 === 0, header: '[DEFAULT_HEADER]', footer: '[DEFAULT_FOOTER]', htmlContent: '', replyTo: 'news@example.com', toField: '{{contact.FIRSTNAME}}', sender: { name: 'Rosetta Shop', id: 1, email: 'news@example.com' }, recipients: { lists: [1 + (k % 5)], exclusionLists: [] }, statistics: { globalStats: sent ? stats : { ...Object.fromEntries(Object.keys(stats).map((s) => [s, 0])) }, campaignStats: [], mirrorClick: 0, remaining: 0, linksStats: {}, statsByDomain: {} }, abTesting: k % 20 === 0, shareLink: `https://example.com/share/${k + 1}`, tag: k % 2 ? 'newsletter' : undefined, createdAt: iso(created), modifiedAt: iso(created + 2 * DAY) };
    });
    const smsCampaigns = Array.from({ length: 8 }, (_, k) => ({ id: k + 1, name: `SMS ${k + 1}`, status: k < 6 ? 'sent' : 'draft', content: `Sale ${k + 1}! STOP to 36173`, scheduledAt: k < 6 ? iso(T0 + k * 30 * DAY) : '', sender: 'ROSETTA', createdAt: iso(T0 + k * 30 * DAY - DAY), modifiedAt: iso(T0 + k * 30 * DAY), recipients: { lists: [7], exclusionLists: [] }, statistics: { delivered: k < 6 ? 95 : 0, sent: k < 6 ? 100 : 0, processing: 0, softBounces: k < 6 ? 3 : 0, hardBounces: k < 6 ? 2 : 0, unsubscriptions: k % 2, answered: k % 3 }, sentDate: k < 6 ? iso(T0 + k * 30 * DAY + HOUR) : undefined, organisationPrefix: 'Rosetta', unsubscribeInstruction: 'STOP to 36173' }));
    const templates = Array.from({ length: 15 }, (_, k) => ({ id: k + 1, name: `Template ${k + 1}`, subject: `Hello {{contact.FIRSTNAME}} ${k + 1}`, isActive: k % 5 !== 4, testSent: k % 2 === 0, sender: { name: 'Rosetta Shop', email: 'shop@example.com', id: 1 }, replyTo: 'shop@example.com', toField: '', tag: k % 3 ? 'orders' : '', htmlContent: '<html><body>Hi</body></html>', createdAt: iso(T0 - (100 - k) * DAY), modifiedAt: iso(T0 + k * DAY) }));
    const senders = [
      { id: 1, name: 'Rosetta Shop', email: 'shop@example.com', active: true, ips: [] },
      { id: 2, name: 'Rosetta News', email: 'news@example.com', active: true, ips: [{ ip: '198.51.100.9', domain: 'mail.example.com', weight: 100 }] },
      { id: 3, name: 'Old sender', email: 'old@example.com', active: false, ips: [] },
    ];
    // Events: 100 a day (one every 14 minutes from midnight UTC) on each of
    // the 45 days before today.
    const events = [];
    for (let d = 45; d >= 1; d -= 1) for (let j = 0; j < 100; j += 1) events.push(event(today - d * DAY + j * 14 * MIN, (45 - d) * 100 + j));
    const deals = Array.from({ length: 75 }, (_, i) => deal(i + 1, i < 5 ? Date.parse('2024-10-01T00:00:00Z') + i * DAY : T0 + (i - 5) * 3 * DAY + 2 * HOUR));
    const companies = Array.from({ length: 60 }, (_, i) => company(i + 1, i < 10 ? Date.parse('2024-08-01T00:00:00Z') + i * DAY : T0 + (i - 10) * 4 * DAY + HOUR));
    data = { contacts, lists, folders, emailCampaigns, smsCampaigns, templates, senders, events, deals, companies };
    nextId = { contacts: 1251, lists: 61, deals: 76, companies: 61 };
  };
  build();

  // A page: limit (with its default and most) and offset, sorted by
  // creation (desc unless sort=asc).
  const pageOf = (req, rows, { key, max, byDefault, created = (r) => r.createdAt, count = true }) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : byDefault;
    const offset = req.query.has('offset') ? Number(req.query.get('offset')) : 0;
    if (!(Number.isInteger(limit) && limit >= 0)) return fail(400, 'invalid_parameter', 'limit must be a number');
    if (limit > max) return fail(400, 'out_of_range', `Limit exceeds max value ${max}`);
    if (!(Number.isInteger(offset) && offset >= 0)) return fail(400, 'invalid_parameter', 'offset must be a number');
    const sort = req.query.get('sort') || 'desc';
    if (!['asc', 'desc'].includes(sort)) return fail(400, 'invalid_parameter', 'sort must be asc or desc');
    const sorted = rows.slice().sort((a, b) => (created(a) < created(b) ? -1 : created(a) > created(b) ? 1 : 0));
    if (sort === 'desc') sorted.reverse();
    const out = { [key]: sorted.slice(offset, offset + limit) };
    if (count) out.count = rows.length;
    return { json: out };
  };

  // modifiedSince: rows modified after the time.
  const since = (req, rows, modified) => {
    const raw = req.query.get('modifiedSince');
    if (!raw) return { rows };
    const t = Date.parse(raw);
    if (Number.isNaN(t) || !/T/.test(raw)) return { error: fail(400, 'invalid_parameter', 'modifiedSince is not a valid date-time') };
    return { rows: rows.filter((r) => Date.parse(modified(r)) > t) };
  };

  const events = (req) => {
    const start = req.query.get('startDate');
    const end = req.query.get('endDate');
    if (!!start !== !!end) return fail(400, 'missing_parameter', 'startDate and endDate must be given together');
    let from;
    let to;
    if (start) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return fail(400, 'invalid_parameter', 'startDate and endDate are days (YYYY-MM-DD)');
      from = Date.parse(`${start}T00:00:00Z`);
      to = Date.parse(`${end}T00:00:00Z`) + DAY;
      if (to <= from) return fail(400, 'invalid_parameter', 'endDate must be on or after startDate');
      if (to - from > 91 * DAY) return fail(400, 'out_of_range', 'The date range can not exceed 90 days');
    } else {
      to = today + DAY;
      from = today - 30 * DAY;
    }
    const rows = data.events.filter((e) => Date.parse(e.date) >= from && Date.parse(e.date) < to);
    return pageOf(req, rows, { key: 'events', max: 5000, byDefault: 2500, created: (e) => e.date, count: false });
  };

  const handler = (req) => {
    if (req.headers['api-key'] !== API_KEY) return fail(401, 'unauthorized', 'Key not found');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'x-sib-ratelimit-limit': '10', 'x-sib-ratelimit-remaining': '0', 'x-sib-ratelimit-reset': '1' }, json: { code: 'too_many_requests', message: 'Too many requests' } };
    if (req.method !== 'GET') return fail(405, 'method_not_allowed', 'Method not allowed');
    const resource = req.path.replace(/^\/v3\//, '');
    switch (resource) {
      case 'account':
        return { json: { organization_id: 'org-1', user_id: 9001, enterprise: false, email: 'owner@example.com', firstName: 'Ana', lastName: 'Owner', companyName: 'Rosetta Shop', address: { street: '1 Main St', city: 'Paris', zipCode: '75001', country: 'France' }, plan: [{ type: 'free', creditsType: 'sendLimit', credits: 300 }], relay: { enabled: true, data: { userName: 'owner@example.com', relay: 'smtp-relay.brevo.com', port: 587 } } } };
      case 'contacts': {
        const f = since(req, data.contacts, (c) => c.modifiedAt);
        if (f.error) return f.error;
        return pageOf(req, f.rows, { key: 'contacts', max: 1000, byDefault: 50 });
      }
      case 'contacts/lists':
        return pageOf(req, data.lists, { key: 'lists', max: 50, byDefault: 10, created: (l) => l.id });
      case 'contacts/folders':
        return pageOf(req, data.folders, { key: 'folders', max: 50, byDefault: 10, created: (l) => l.id });
      case 'emailCampaigns':
        return pageOf(req, data.emailCampaigns, { key: 'campaigns', max: 100, byDefault: 50 });
      case 'smsCampaigns':
        return pageOf(req, data.smsCampaigns, { key: 'campaigns', max: 1000, byDefault: 500 });
      case 'smtp/templates':
        return pageOf(req, data.templates, { key: 'templates', max: 1000, byDefault: 50 });
      case 'senders':
        return { json: { senders: data.senders } };
      case 'smtp/statistics/events':
        return events(req);
      case 'crm/deals': {
        const f = since(req, data.deals, (d) => d.attributes.last_updated_date);
        if (f.error) return f.error;
        return pageOf(req, f.rows, { key: 'items', max: 100, byDefault: 50, created: (d) => d.attributes.created_at, count: false });
      }
      case 'companies': {
        const f = since(req, data.companies, (c) => c.attributes.last_updated_at);
        if (f.error) return f.error;
        if (req.query.has('offset')) return fail(400, 'invalid_parameter', 'offset is not a parameter of this endpoint');
        const page = req.query.has('page') ? Number(req.query.get('page')) : 1;
        const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 50;
        if (!(Number.isInteger(page) && page >= 1)) return fail(400, 'invalid_parameter', 'page must be 1 or more');
        const q = new URLSearchParams(req.query);
        q.delete('page');
        q.set('offset', String((page - 1) * limit));
        return pageOf({ ...req, query: q }, f.rows, { key: 'items', max: 100, byDefault: 50, created: (c) => c.attributes.created_at, count: false });
      }
      default:
        return fail(404, 'document_not_found', 'Not found');
    }
  };

  return {
    apiKey: API_KEY,
    handler,
    reset: build,
    today,
    // Four new contacts and two changed; a new list; five new events
    // today; a new deal and one changed; a new company and one changed.
    advance: () => {
      const now = Date.now();
      for (let j = 0; j < 4; j += 1) data.contacts.push(contact(nextId.contacts++, now - (4 - j) * MIN));
      for (const id of [10, 600]) Object.assign(data.contacts.find((c) => c.id === id), { modifiedAt: iso(now - 30 * 1000), emailBlacklisted: true });
      const k = nextId.lists++;
      data.lists.push({ id: k, name: `List ${k}`, totalBlacklisted: 0, totalSubscribers: 0, uniqueSubscribers: 0, folderId: 1 });
      for (let j = 0; j < 5; j += 1) data.events.push(event(Math.max(today, now - (5 - j) * MIN), 9000 + j));
      data.deals.push(deal(nextId.deals++, now - 10 * MIN));
      data.deals[2].attributes.deal_stage = 'stage-won';
      data.deals[2].attributes.last_updated_date = iso(now - 5 * MIN);
      data.companies.push(company(nextId.companies++, now - 10 * MIN));
      data.companies[20].attributes.revenue = 99999;
      data.companies[20].attributes.last_updated_at = iso(now - 5 * MIN);
    },
  };
};

module.exports = { createBrevoApi, ORIGIN };
