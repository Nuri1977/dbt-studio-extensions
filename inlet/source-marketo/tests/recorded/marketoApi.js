'use strict';
// Recorded Marketo Engage REST API for the tests, written by hand in the
// shape of Adobe's own Marketo REST API documentation
// (experienceleague.adobe.com/en/docs/marketo-developer); NOT captured from
// a real instance.
//
// https://123-ABC-456.mktorest.com. A custom service's client ID and secret
// get a token from GET /identity/oauth/token?grant_type=client_credentials
// &client_id=…&client_secret=… ({ access_token, token_type: "bearer",
// expires_in, scope }); wrong credentials are refused with HTTP 401
// { error: "unauthorized", error_description: "Bad client credentials" }.
// The REST API (/rest, /bulk) takes the token as "Authorization: Bearer".
// Errors come with HTTP 200 as { requestId, success: false, errors: [{ code,
// message }] }, codes as quoted numbers: 601 token invalid, 602 token
// expired, 606 rate limit (one of each on the way), 1003 invalid data, 1029
// bulk export queue full (once).
//
// Lead database: GET /rest/v1/leads/describe.json (fields with dataType and
// rest.name); GET /rest/v1/activities/types.json; GET
// /rest/v1/activities/pagingtoken.json?sinceDatetime=<ISO time> gives a
// nextPageToken for that time; GET /rest/v1/activities.json?nextPageToken=…
// &activityTypeIds=<at most 10>&batchSize=<at most 300> gives { result,
// nextPageToken, moreResult } (a page can be short and still have
// moreResult true); activity dates as 2025-01-01T00:11:00+0000. GET
// /rest/v1/lists/{id}/leads.json (batchSize at most 300, nextPageToken only
// while more follow).
// Bulk lead export: POST /bulk/v1/leads/export/create.json { fields,
// format, filter: { updatedAt | createdAt: { startAt, endAt } } } (ISO times
// without milliseconds, at most 31 days), POST …/{exportId}/enqueue.json,
// GET …/{exportId}/status.json (Queued, Processing, then Completed with
// numberOfRecords and fileSize), GET …/{exportId}/file.json (CSV, a header
// row of REST API names, empty values written null).
// Asset API: GET /rest/asset/v1/{programs, smartCampaigns, staticLists,
// emails, emailTemplates}.json with offset and maxReturn (at most 200), and
// earliestUpdatedAt/latestUpdatedAt (not for email templates); times as
// 2025-01-01T00:05:00Z+0000; an empty answer has no result and the warning
// "No assets found for the given search criteria.".

const crypto = require('node:crypto');

const ORIGIN = 'https://123-abc-456.mktorest.com';
const CLIENT_ID = '0f3c2a1e-7b6d-4c58-9e21-5a4b3c2d1e0f';
const CLIENT_SECRET = 'recordedMarketoClientSecret00000';
const TOKEN = 'recorded-marketo-token:ab';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { leads: 1600, oldLeads: 100, activities: 3050, oldActivities: 50, programs: 250, campaigns: 230, lists: 12, emails: 210, templates: 15 };
const TYPE_IDS = [1, 2, 6, 7, 9, 10, 11, 12, 13, 22, 24, 46];

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const assetTime = (t) => `${iso(t)}+0000`;
const activityTime = (t) => `${new Date(t).toISOString().slice(0, 19)}+0000`;
const requestId = () => `${crypto.randomBytes(2).toString('hex')}#${Date.now().toString(16)}`;
const ok = (extra) => ({ json: { requestId: requestId(), success: true, ...extra } });
const fail = (code, message) => ({ json: { requestId: requestId(), success: false, errors: [{ code: String(code), message }] } });
const parseIso = (text) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:?\d{2})$/.test(text || '') ? Date.parse(text) : NaN);

// Fields of the lead database, as describe gives them; the custom fields
// customerTier and productInterest included. middleName, salutation and
// leadRole are left out on purpose: the source asks only for fields the
// instance has.
const FIELDS = [
  ['id', 'Id', 'integer'], ['email', 'Email Address', 'email'], ['firstName', 'First Name', 'string'], ['lastName', 'Last Name', 'string'],
  ['title', 'Job Title', 'string'], ['company', 'Company Name', 'string'], ['phone', 'Phone Number', 'phone'], ['address', 'Address', 'text'],
  ['city', 'City', 'string'], ['country', 'Country', 'string'], ['annualRevenue', 'Annual Revenue', 'currency'], ['numberOfEmployees', 'Num Employees', 'integer'],
  ['leadSource', 'Lead Source', 'string'], ['leadStatus', 'Lead Status', 'string'], ['leadScore', 'Lead Score', 'integer'], ['unsubscribed', 'Unsubscribed', 'boolean'],
  ['emailInvalid', 'Email Invalid', 'boolean'], ['doNotCall', 'Do Not Call', 'boolean'], ['sfdcType', 'SFDC Type', 'string'], ['acquisitionProgramId', 'Acquisition Program Id', 'string'],
  ['createdAt', 'Created At', 'datetime'], ['updatedAt', 'Updated At', 'datetime'],
  ['customerTier', 'Customer Tier', 'string'], ['productInterest', 'Product Interest', 'string'],
];
const FIELD_NAMES = new Set(FIELDS.map((f) => f[0]));

const TYPES = [
  { id: 1, name: 'Visit Webpage', description: 'User visits a web page', primaryAttribute: { name: 'Webpage ID', dataType: 'integer' }, attributes: [{ name: 'Client IP Address', dataType: 'string' }, { name: 'Query Parameters', dataType: 'string' }, { name: 'User Agent', dataType: 'string' }, { name: 'Webpage URL', dataType: 'string' }] },
  { id: 2, name: 'Fill Out Form', description: 'User fills out and submits form on web page', primaryAttribute: { name: 'Webform ID', dataType: 'integer' }, attributes: [{ name: 'Client IP Address', dataType: 'string' }, { name: 'Form Fields', dataType: 'text' }, { name: 'Webpage ID', dataType: 'integer' }] },
  { id: 6, name: 'Send Email', description: 'Send Marketo Email to a person', primaryAttribute: { name: 'Mailing ID', dataType: 'integer' }, attributes: [{ name: 'Campaign Run ID', dataType: 'integer' }, { name: 'Step ID', dataType: 'integer' }] },
  { id: 7, name: 'Email Delivered', description: 'Marketo Email is delivered to a person', primaryAttribute: { name: 'Mailing ID', dataType: 'integer' }, attributes: [{ name: 'Campaign Run ID', dataType: 'integer' }] },
  { id: 9, name: 'Unsubscribe Email', description: 'Person unsubscribes from Marketo Emails', primaryAttribute: { name: 'Mailing ID', dataType: 'integer' }, attributes: [{ name: 'Client IP Address', dataType: 'string' }] },
  { id: 10, name: 'Open Email', description: 'User opens Marketo Email', primaryAttribute: { name: 'Mailing ID', dataType: 'integer' }, attributes: [{ name: 'Device', dataType: 'string' }, { name: 'Is Mobile Device', dataType: 'boolean' }] },
  { id: 11, name: 'Click Email', description: 'User clicks on a link in a Marketo Email', primaryAttribute: { name: 'Mailing ID', dataType: 'integer' }, attributes: [{ name: 'Link', dataType: 'string' }, { name: 'Device', dataType: 'string' }] },
  { id: 12, name: 'New Lead', description: 'New person', primaryAttribute: { name: 'Lead ID', dataType: 'integer' }, attributes: [{ name: 'Source Type', dataType: 'string' }] },
  { id: 13, name: 'Change Data Value', description: 'Changed attribute value for a person', primaryAttribute: { name: 'Attribute Name', dataType: 'string' }, attributes: [{ name: 'New Value', dataType: 'string' }, { name: 'Old Value', dataType: 'string' }, { name: 'Reason', dataType: 'string' }] },
  { id: 22, name: 'Change Score', description: 'Change a score value for a person', primaryAttribute: { name: 'Score Name', dataType: 'string' }, attributes: [{ name: 'Change Value', dataType: 'string' }, { name: 'New Value', dataType: 'integer' }, { name: 'Old Value', dataType: 'integer' }] },
  { id: 24, name: 'Add to List', description: 'Add a person to a list', primaryAttribute: { name: 'List ID', dataType: 'integer' }, attributes: [{ name: 'Source', dataType: 'string' }] },
  { id: 46, name: 'Interesting Moment', description: 'An interesting moment for a person', primaryAttribute: { name: 'Milestone ID', dataType: 'integer' }, attributes: [{ name: 'Description', dataType: 'string' }, { name: 'Type', dataType: 'string' }] },
];

// CSV as Marketo writes it: quoted when needed, empty values as null.
const csvValue = (v) => {
  if (v === null || v === undefined || v === '') return 'null';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const createMarketoApi = () => {
  let data;
  let jobs;
  let queueFullOnce;
  let rateLimitOnce;
  let expiredOnce;

  const lead = (k, updated) => ({
    id: 1000 + k,
    email: `lead${k}@example.com`,
    firstName: `First${k}`,
    lastName: `Last${k}`,
    title: k % 13 === 0 ? 'VP "Growth"' : `Title ${k % 9}`,
    company: k % 5 === 0 ? 'Acme, Inc.' : `Company ${k % 40}`,
    phone: k % 3 ? `+389 2 ${String(100000 + k).slice(-6)}` : null,
    address: k % 50 === 0 ? '1 Main St\nSuite 2' : `${k} Market St`,
    city: k % 2 ? 'Skopje' : 'Berlin',
    country: k % 2 ? 'North Macedonia' : 'Germany',
    annualRevenue: k % 4 ? 125000.5 + k : null,
    numberOfEmployees: k % 4 ? 10 + k : null,
    leadSource: ['Website', 'Webinar', 'Trade Show', null][k % 4],
    leadStatus: ['Open', 'Working', 'Qualified'][k % 3],
    leadScore: k % 100,
    unsubscribed: k % 23 === 0,
    emailInvalid: k % 31 === 0,
    doNotCall: false,
    sfdcType: k % 2 ? 'Lead' : 'Contact',
    acquisitionProgramId: k % 6 ? `${1000 + (k % 20)}.0` : null,
    createdAt: iso(updated - 30 * DAY),
    updatedAt: iso(updated),
    customerTier: ['gold', 'silver', null][k % 3],
    productInterest: k % 2 ? 'Analytics' : 'Ingestion',
  });

  const activity = (k, at) => {
    const typeId = TYPE_IDS[k % TYPE_IDS.length];
    const email = [6, 7, 9, 10, 11].includes(typeId);
    return {
      id: 500000 + k,
      marketoGUID: String(500000 + k),
      leadId: 1000 + ((k * 7) % COUNTS.leads),
      activityDate: activityTime(at),
      activityTypeId: typeId,
      ...(email || typeId === 24 ? { campaignId: 2000 + (k % 30) } : {}),
      primaryAttributeValueId: email ? 3000 + (k % 20) : typeId === 13 ? 51 : 4000 + (k % 10),
      primaryAttributeValue: email ? `Newsletter ${k % 20}` : typeId === 13 ? 'Lead Status' : `Item ${k % 10}`,
      attributes: typeId === 1
        ? [{ name: 'Client IP Address', value: `203.0.113.${k % 250}` }, { name: 'User Agent', value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, { name: 'Webpage URL', value: '/pricing' }]
        : typeId === 13 ? [{ name: 'New Value', value: 'Working' }, { name: 'Old Value', value: 'Open' }, { name: 'Reason', value: 'Changed by smart campaign' }]
          : typeId === 10 ? [{ name: 'Device', value: 'iPhone' }, { name: 'Is Mobile Device', value: true }]
            : [],
    };
  };

  const folder = (k, kind) => ({ type: kind, value: 10 + (k % 5), folderName: kind === 'Program' ? `Program ${k % 5}` : `Folder ${k % 5}` });

  const program = (k, updated) => ({
    id: 1000 + k,
    name: `Program ${k}`,
    description: k % 3 ? `Program number ${k}` : '',
    createdAt: assetTime(updated - 10 * DAY),
    updatedAt: assetTime(updated),
    url: `https://app-sj01.marketo.com/#PG${1000 + k}A1`,
    type: ['Default', 'Event', 'Engagement', 'Email', 'webinar'][k % 5],
    channel: ['Webinar', 'Email Send', 'Nurture', 'Email Blast', 'Webinar'][k % 5],
    folder: folder(k, 'Folder'),
    status: ['', 'on', 'off', 'unlocked', ''][k % 5],
    workspace: 'Default',
    headStart: false,
  });

  const campaign = (k, updated) => ({
    id: 2000 + k,
    name: `Campaign ${k}`,
    description: k % 4 ? `Smart campaign ${k}` : '',
    createdAt: assetTime(updated - 5 * DAY),
    updatedAt: assetTime(updated),
    status: ['Never Run', 'Active', 'Inactive', 'Completed'][k % 4],
    type: ['batch', 'trigger', 'batch', 'default'][k % 4],
    isSystem: k % 50 === 0,
    isActive: k % 4 === 1,
    isRequestable: k % 7 === 0,
    recurrence: { weekdayOnly: k % 2 === 0, ...(k % 4 === 0 ? { startAt: assetTime(updated), interval: 1, intervalType: 'Daily' } : {}) },
    qualificationRuleType: ['once', 'any', 'interval'][k % 3],
    workspace: 'Default',
    smartListId: 5000 + k,
    flowId: 6000 + k,
    computedUrl: `https://app-sj01.marketo.com/#SC${2000 + k}A1`,
    folder: { id: 1000 + (k % 250), type: 'Program' },
    isCommunicationLimitEnabled: k % 2 === 1,
  });

  const list = (k, updated) => ({
    id: 1001 + k,
    name: `List ${k}`,
    ...(k % 2 ? { description: `Static list ${k}` } : {}),
    createdAt: assetTime(updated - DAY),
    updatedAt: assetTime(updated),
    folder: { id: 10 + (k % 3), type: k % 2 ? 'Folder' : 'Program' },
    computedUrl: `https://app-sj01.marketo.com/#ST${1001 + k}A1`,
    workspace: 'Default',
  });

  const email = (k, updated) => ({
    id: 3000 + k,
    name: `Email ${k}`,
    description: '',
    createdAt: assetTime(updated - 2 * DAY),
    updatedAt: assetTime(updated),
    url: `https://app-sj01.marketo.com/#EM${3000 + k}A1`,
    subject: { type: 'Text', value: `Newsletter ${k}` },
    fromName: { type: 'Text', value: 'Rosetta' },
    fromEmail: { type: 'Text', value: 'news@example.com' },
    replyEmail: { type: 'Text', value: 'reply@example.com' },
    folder: folder(k, 'Program'),
    operational: k % 10 === 0,
    textOnly: false,
    publishToMSI: false,
    webView: k % 3 === 0,
    status: k % 4 ? 'approved' : 'draft',
    template: 100 + (k % COUNTS.templates),
    workspace: 'Default',
    isOpenTrackingDisabled: false,
    version: 2,
    autoCopyToText: true,
    preHeader: k % 2 ? `Read issue ${k}` : null,
    ccFields: [],
  });

  const template = (k, updated) => ({
    id: 100 + k,
    name: `Template ${k}`,
    description: k % 2 ? `Email template ${k}` : '',
    createdAt: assetTime(updated - DAY),
    updatedAt: assetTime(updated),
    url: `https://app-sj01.marketo.com/#ET${100 + k}A1`,
    folder: folder(k, 'Folder'),
    status: k % 3 ? 'approved' : 'draft',
    workspace: 'Default',
    version: 2,
  });

  const build = () => {
    // Leads: the first 100 last changed in 2024, then one every 8 hours.
    const leads = Array.from({ length: COUNTS.leads }, (_, k) => lead(k, k < COUNTS.oldLeads ? T0 - (120 - k) * DAY : T0 + (k - COUNTS.oldLeads) * 8 * HOUR + 7 * MINUTE));
    // Activities: the first 50 in 2024, then one every 3 hours.
    const activities = Array.from({ length: COUNTS.activities }, (_, k) => activity(k, k < COUNTS.oldActivities ? T0 - (60 - k) * DAY : T0 + (k - COUNTS.oldActivities) * 3 * HOUR + 11 * MINUTE));
    const programs = Array.from({ length: COUNTS.programs }, (_, k) => program(k, T0 + k * 36 * HOUR + 5 * MINUTE));
    const campaigns = Array.from({ length: COUNTS.campaigns }, (_, k) => campaign(k, T0 + k * 40 * HOUR + 3 * MINUTE));
    const lists = Array.from({ length: COUNTS.lists }, (_, k) => list(k, T0 + k * 20 * DAY));
    const members = {};
    lists.forEach((l, k) => {
      const count = k === 0 ? 650 : k * 3;
      members[l.id] = Array.from({ length: count }, (_, j) => leads[(k * 11 + j) % leads.length]);
    });
    const emails = Array.from({ length: COUNTS.emails }, (_, k) => email(k, T0 + k * 40 * HOUR + 9 * MINUTE));
    const templates = Array.from({ length: COUNTS.templates }, (_, k) => template(k, T0 + k * 15 * DAY));
    data = { leads, activities, programs, campaigns, lists, members, emails, templates };
    jobs = new Map();
    queueFullOnce = true;
    rateLimitOnce = true;
    expiredOnce = true;
  };
  build();

  // Paging tokens: opaque to the client.
  const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const decode = (t) => {
    try {
      return JSON.parse(Buffer.from(String(t), 'base64url').toString());
    } catch (e) {
      return null;
    }
  };

  const browse = (req, rows, { dated }) => {
    const maxReturn = req.query.has('maxReturn') ? Number(req.query.get('maxReturn')) : 20;
    if (!(maxReturn >= 1 && maxReturn <= 200)) return fail(1003, 'maxReturn must be between 1 and 200');
    const offset = Number(req.query.get('offset') || 0);
    let found = rows;
    if (dated && (req.query.has('earliestUpdatedAt') || req.query.has('latestUpdatedAt'))) {
      const from = req.query.has('earliestUpdatedAt') ? parseIso(req.query.get('earliestUpdatedAt')) : -Infinity;
      const to = req.query.has('latestUpdatedAt') ? parseIso(req.query.get('latestUpdatedAt')) : Infinity;
      if (Number.isNaN(from) || Number.isNaN(to)) return fail(1003, 'Invalid date format for earliestUpdatedAt or latestUpdatedAt');
      if (from >= to) return fail(1003, 'earliestUpdatedAt must be before latestUpdatedAt');
      found = rows.filter((r) => {
        const t = Date.parse(r.updatedAt.replace(/Z\+0000$/, 'Z'));
        return t >= from && t <= to;
      });
    }
    const page = found.slice(offset, offset + maxReturn);
    if (!page.length) return ok({ errors: [], warnings: ['No assets found for the given search criteria.'] });
    return ok({ errors: [], warnings: [], result: page });
  };

  const sortedActivities = (since, types) => data.activities
    .filter((a) => Date.parse(a.activityDate) >= since && types.includes(a.activityTypeId))
    .sort((a, b) => Date.parse(a.activityDate) - Date.parse(b.activityDate) || a.id - b.id);

  const exportCsv = (job) => {
    const filterName = Object.keys(job.filter)[0];
    const { startAt, endAt } = job.filter[filterName];
    const from = Date.parse(startAt);
    const to = Date.parse(endAt);
    const rows = data.leads.filter((l) => {
      const t = Date.parse(l[filterName]);
      return t >= from && t <= to;
    });
    const lines = [job.fields.join(','), ...rows.map((l) => job.fields.map((f) => csvValue(l[f])).join(','))];
    return { rows: rows.length, text: `${lines.join('\n')}\n` };
  };

  const bulk = (req, p) => {
    if (p === '/bulk/v1/leads/export/create.json') {
      if (req.method !== 'POST') return { status: 405, text: 'Method Not Allowed' };
      const body = req.body || {};
      if (!Array.isArray(body.fields) || !body.fields.length) return fail(1003, 'fields is required');
      const unknown = body.fields.filter((f) => !FIELD_NAMES.has(f));
      if (unknown.length) return fail(1003, `Invalid field: ${unknown.join(',')}`);
      const names = Object.keys(body.filter || {});
      if (names.length !== 1 || !['createdAt', 'updatedAt'].includes(names[0])) return fail(1003, 'Invalid filter type');
      const { startAt, endAt } = body.filter[names[0]] || {};
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(startAt || '') || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(endAt || '')) return fail(1003, 'Invalid date format');
      if (Date.parse(endAt) - Date.parse(startAt) > 31 * DAY) return fail(1003, 'Date range must not exceed 31 days');
      if (Date.parse(endAt) < Date.parse(startAt)) return fail(1003, 'endAt must be after startAt');
      const exportId = crypto.randomUUID();
      const createdAt = iso(Date.now());
      jobs.set(exportId, { exportId, fields: body.fields, filter: body.filter, format: body.format || 'CSV', status: 'Created', createdAt, polls: 0 });
      return ok({ result: [{ exportId, format: body.format || 'CSV', status: 'Created', createdAt }] });
    }
    const m = /^\/bulk\/v1\/leads\/export\/([^/]+)\/(enqueue|status|file)\.json$/.exec(p);
    if (!m) return { status: 404, text: 'Not Found' };
    const job = jobs.get(m[1]);
    if (!job) return fail(1003, 'Export job not found');
    if (m[2] === 'enqueue') {
      if (req.method !== 'POST') return { status: 405, text: 'Method Not Allowed' };
      if (queueFullOnce) {
        queueFullOnce = false;
        return fail(1029, 'Too many jobs in queue');
      }
      if (job.status !== 'Created') return fail(1029, 'Job already queued');
      job.status = 'Queued';
      job.queuedAt = iso(Date.now());
      return ok({ result: [{ exportId: job.exportId, format: job.format, status: 'Queued', createdAt: job.createdAt, queuedAt: job.queuedAt }] });
    }
    if (m[2] === 'status') {
      if (job.status === 'Queued') job.status = 'Processing';
      else if (job.status === 'Processing') {
        const out = exportCsv(job);
        Object.assign(job, { status: 'Completed', numberOfRecords: out.rows, fileSize: Buffer.byteLength(out.text), fileChecksum: `sha256:${crypto.createHash('sha256').update(out.text).digest('hex')}`, finishedAt: iso(Date.now()), text: out.text });
      }
      const { exportId, format, status, createdAt, queuedAt, numberOfRecords, fileSize, fileChecksum, finishedAt } = job;
      return ok({ result: [{ exportId, format, status, createdAt, queuedAt, ...(status === 'Completed' ? { startedAt: queuedAt, finishedAt, numberOfRecords, fileSize, fileChecksum } : {}) }] });
    }
    if (job.status !== 'Completed') return fail(1003, 'Job not completed');
    return { text: job.text, headers: { 'content-type': 'text/csv;charset=UTF-8' } };
  };

  const handler = (req) => {
    if (req.path === '/identity/oauth/token') {
      if (req.query.get('grant_type') !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: `Unsupported grant type: ${req.query.get('grant_type')}` } };
      if (req.query.get('client_id') !== CLIENT_ID || req.query.get('client_secret') !== CLIENT_SECRET) return { status: 401, json: { error: 'unauthorized', error_description: 'Bad client credentials' } };
      return { json: { access_token: TOKEN, token_type: 'bearer', expires_in: 3599, scope: 'inlet-api@example.com' } };
    }
    const p = req.path;
    if (!p.startsWith('/rest/') && !p.startsWith('/bulk/')) return { status: 404, text: 'Not Found' };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(601, 'Access token invalid');
    if (p.startsWith('/bulk/')) return bulk(req, p);
    if (req.method !== 'GET') return { status: 405, text: 'Method Not Allowed' };

    if (p === '/rest/v1/leads/describe.json') {
      return ok({ result: FIELDS.map(([name, displayName, dataType], i) => ({ id: i + 1, displayName, dataType, ...(['string', 'email', 'phone'].includes(dataType) ? { length: 255 } : {}), rest: { name, readOnly: ['id', 'createdAt', 'updatedAt'].includes(name) }, soap: { name: name[0].toUpperCase() + name.slice(1), readOnly: false } })) });
    }
    if (p === '/rest/v1/activities/types.json') return ok({ result: TYPES });
    if (p === '/rest/v1/activities/pagingtoken.json') {
      const since = parseIso(req.query.get('sinceDatetime'));
      if (Number.isNaN(since)) return fail(1003, 'Invalid sinceDatetime');
      return ok({ nextPageToken: encode({ s: since, o: 0 }) });
    }
    if (p === '/rest/v1/activities.json') {
      if (expiredOnce) {
        expiredOnce = false;
        return fail(602, 'Access token expired');
      }
      const token = decode(req.query.get('nextPageToken'));
      if (!token) return fail(1003, 'Invalid nextPageToken');
      const types = String(req.query.get('activityTypeIds') || '').split(',').filter(Boolean).map(Number);
      if (!types.length) return fail(1003, 'activityTypeIds is required');
      if (types.length > 10) return fail(1003, 'activityTypeIds count exceeds 10');
      const batch = req.query.has('batchSize') ? Number(req.query.get('batchSize')) : 300;
      if (!(batch >= 1 && batch <= 300)) return fail(1003, 'batchSize must be between 1 and 300');
      const rows = sortedActivities(token.s, types);
      // The first page is short, as Marketo's can be, with more to follow.
      const size = token.o === 0 && rows.length > batch ? Math.floor(batch * 0.8) : batch;
      const page = rows.slice(token.o, token.o + size);
      const more = token.o + page.length < rows.length;
      return ok({ nextPageToken: encode({ s: token.s, o: token.o + page.length }), moreResult: more, ...(page.length ? { result: page } : {}) });
    }
    const lm = /^\/rest\/v1\/lists\/(\d+)\/leads\.json$/.exec(p);
    if (lm) {
      const rows = data.members[lm[1]];
      if (!rows) return fail(1013, 'List not found');
      const batch = req.query.has('batchSize') ? Number(req.query.get('batchSize')) : 300;
      if (!(batch >= 1 && batch <= 300)) return fail(1003, 'batchSize must be between 1 and 300');
      const token = req.query.has('nextPageToken') ? decode(req.query.get('nextPageToken')) : { o: 0 };
      if (!token) return fail(1003, 'Invalid nextPageToken');
      const fields = (req.query.get('fields') || 'id,email,firstName,lastName,createdAt,updatedAt').split(',');
      const page = rows.slice(token.o, token.o + batch).map((l) => Object.fromEntries(fields.filter((f) => f in l).map((f) => [f, l[f]])));
      const more = token.o + batch < rows.length;
      return ok({ ...(page.length ? { result: page } : {}), ...(more ? { nextPageToken: encode({ o: token.o + batch }) } : {}) });
    }
    if (p === '/rest/asset/v1/programs.json') return browse(req, data.programs, { dated: true });
    if (p === '/rest/asset/v1/smartCampaigns.json') {
      if (rateLimitOnce) {
        rateLimitOnce = false;
        return fail(606, "Max rate limit '100' exceeded with in '20' secs");
      }
      return browse(req, data.campaigns, { dated: true });
    }
    if (p === '/rest/asset/v1/staticLists.json') return browse(req, data.lists, { dated: true });
    if (p === '/rest/asset/v1/emails.json') return browse(req, data.emails, { dated: true });
    if (p === '/rest/asset/v1/emailTemplates.json') return browse(req, data.templates, { dated: false });
    return { status: 404, text: 'Not Found' };
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    token: TOKEN,
    handler,
    data: () => data,
    reset: build,
    // Three new leads, one 2024 lead and one recent lead changed; 25 new
    // activities; a program changed and a new one; a new smart campaign; an
    // email changed; a new static list with two members and a member added
    // to list 1002; a new email template.
    advance: () => {
      const now = Date.now();
      for (let j = 0; j < 3; j += 1) data.leads.push(lead(COUNTS.leads + j, now - (3 - j) * HOUR));
      Object.assign(data.leads[10], { firstName: 'Changed', updatedAt: iso(now - 30 * MINUTE) });
      Object.assign(data.leads[900], { leadStatus: 'Qualified', leadScore: 99, updatedAt: iso(now - 20 * MINUTE) });
      for (let j = 0; j < 25; j += 1) data.activities.push(activity(COUNTS.activities + j, now - (25 - j) * 20 * MINUTE));
      Object.assign(data.programs[5], { name: 'Program 5 renamed', updatedAt: assetTime(now - HOUR) });
      data.programs.push(program(COUNTS.programs, now - 2 * HOUR));
      data.campaigns.push(campaign(COUNTS.campaigns, now - 2 * HOUR));
      Object.assign(data.emails[7], { subject: { type: 'Text', value: 'Newsletter 7, corrected' }, updatedAt: assetTime(now - HOUR) });
      const newList = list(COUNTS.lists, now - HOUR);
      data.lists.push(newList);
      data.members[newList.id] = data.leads.slice(-2);
      data.members[1002].push(data.leads[5]);
      data.templates.push(template(COUNTS.templates, now - HOUR));
    },
  };
};

module.exports = { createMarketoApi, ORIGIN, CLIENT_ID, CLIENT_SECRET, T0, TYPE_IDS };
