'use strict';
// Code the Marketo config cannot say on its own.
//
// marketoAuth, the sign-in: a custom service's client ID and secret get an
// access token from the instance's Identity endpoint
// (GET https://<instance>.mktorest.com/identity/oauth/token with
// grant_type=client_credentials), sent as "Authorization: Bearer". A token
// lasts an hour; Marketo gives the same token again while it is valid, so it
// is kept (less a minute) and shared by every sync with the same settings.
//
// Every stream is read here, through `call`: Marketo answers almost every
// error with HTTP 200 and { success: false, errors: [{ code, message }] },
// which the engine would take for a page with no records. `call` turns such
// an answer into an error, gets a new token on 601/602 (token invalid or
// expired), and waits and tries again on 606 (more than 100 calls in 20
// seconds), 615 (more than 10 at once) and Marketo's temporary errors.
// The requests go out the config's way (its address, the sign-in, HTTP
// retries).
//
// readLeads         a bulk lead export per window of at most 31 days
//                   (Marketo's limit), filtered on updatedAt (or createdAt),
//                   from where the read starts to now: create, enqueue, wait
//                   for Completed, download the CSV file
// readActivityTypes /rest/v1/activities/types.json
// readActivities    /rest/v1/activities.json for up to ten activity types at
//                   a time, from a paging token for where the read starts
// readPrograms, readSmartCampaigns, readStaticLists, readEmails,
// readEmailTemplates
//                   the Asset API's browse endpoints, 200 to a page (offset,
//                   maxReturn), with earliestUpdatedAt/latestUpdatedAt where
//                   Marketo documents them and the read has a start; an
//                   answer with no result (a "No assets found" warning, or
//                   error 702) is an empty page
// readListMembers   /rest/v1/lists/{id}/leads.json for one static list (the
//                   slice), 300 to a page with nextPageToken
// checkProblem      the message for Test source when Marketo refuses

const crypto = require('node:crypto');

const ASSET_PAGE = 200;
const LEAD_PAGE = 300;
const TYPES_PER_CALL = 10;
const WINDOW_DAYS = 31;
const DAY = 86400000;
const TOKEN_CODES = ['601', '602'];
const AGAIN_CODES = ['502', '604', '606', '608', '611', '615'];
// 702 "No data found": an empty page, not an error.
const NOTHING_CODES = ['702'];

// Lead fields kept as their own columns, by their REST API names; only those
// the instance has are asked for.
const STANDARD_LEAD_FIELDS = [
  'id', 'email', 'firstName', 'lastName', 'middleName', 'salutation', 'title', 'company', 'phone', 'mobilePhone', 'fax', 'website',
  'address', 'city', 'state', 'postalCode', 'country', 'industry', 'annualRevenue', 'numberOfEmployees',
  'leadSource', 'leadStatus', 'leadScore', 'leadRole', 'unsubscribed', 'unsubscribedReason', 'emailInvalid', 'doNotCall', 'doNotCallReason',
  'sfdcType', 'sfdcLeadId', 'sfdcContactId', 'sfdcAccountId', 'originalSourceType', 'originalSourceInfo', 'acquisitionProgramId',
  'createdAt', 'updatedAt',
];

let waits = { retry: [20, 30, 60, 60], poll: 60, maxPolls: 360, queueRetries: 30 };

const sessions = new Map(); // access tokens, by settings

const sessionName = (config, vars) => crypto.createHash('sha256').update(`${vars.host}|${String(config.client_id || '').trim()}|${String(config.client_secret || '').trim()}`).digest('hex').slice(0, 32);

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason || new Error('aborted'));
    const timer = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason || new Error('aborted')); }, { once: true });
    return undefined;
  });

const configError = (message, status) => {
  const error = new Error(message);
  error.failureType = 'config_error';
  if (status) error.status = status;
  return error;
};

// auth hook: { headers } with a Bearer access token.
const marketoAuth = async (scope, { http }) => {
  const { config, vars } = scope;
  const name = sessionName(config, vars);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  let res;
  try {
    res = await http.request({
      method: 'GET',
      url: `https://${vars.host}/identity/oauth/token`,
      query: { grant_type: 'client_credentials', client_id: String(config.client_id || '').trim(), client_secret: String(config.client_secret || '').trim() },
      retries: 2,
      errorText: (status, body) => (body && (body.error_description || body.error)) || '',
    });
  } catch (error) {
    const detail = error.body && (error.body.error_description || error.body.error);
    if (error.status === 400 || error.status === 401) throw configError(`Marketo refused the client ID and secret${detail ? ` (${detail})` : ''}. Copy them again from Admin → LaunchPoint → your custom service → View Details, and check that the endpoint is your instance's.`, error.status);
    if (error.status === 404) throw configError(`There is no Marketo Identity service at ${vars.host}. Copy the REST API endpoint from Admin → Web Services.`, 404);
    throw error;
  }
  const body = res.body || {};
  if (!body.access_token) throw configError(`Marketo's Identity service gave no access token${body.error ? ` (${body.error_description || body.error})` : ''}. Check the client ID and secret.`);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

const forgetToken = (config, vars) => sessions.delete(sessionName(config, vars));

const errorOf = (body) => {
  const first = (body && Array.isArray(body.errors) && body.errors[0]) || {};
  return { code: first.code === undefined || first.code === null ? '' : String(first.code), message: first.message || 'unknown error' };
};

const refused = ({ code, message }, path) => {
  let text = `Marketo answered ${code ? `${code} ` : ''}${message} (${path})`;
  if (code === '603') text += '. The API user\'s role needs the read-only permissions in the README, and Admin → Web Services may limit the IP addresses allowed';
  if (code === '607') text += '. The daily API quota resets at midnight US Central time';
  if (code === '1035') text += '. This subscription cannot filter bulk lead exports on updatedAt: set "Find changed leads by" to createdAt, or ask Marketo Support to turn the filter on';
  if (code === '1029') text += '. The bulk export queue is full or the daily export quota (500 MB) is used up';
  const error = new Error(text);
  if (['603', '1035'].includes(code)) error.failureType = 'config_error';
  else if (['607', '1029'].includes(code) || AGAIN_CODES.includes(code)) error.failureType = 'transient_error';
  return error;
};

// One request: the answer's body, after a new token or waiting out limits.
// `empty` lists error codes that mean "nothing found" for this request.
async function call(ctx, req, { empty = [] } = {}) {
  let tokenTries = 0;
  for (let attempt = 0; ; attempt += 1) {
    const res = await ctx.send(req); // eslint-disable-line no-await-in-loop
    const body = res.body;
    if (!body || typeof body !== 'object' || body.success !== false) return body || {};
    const problem = errorOf(body);
    if (empty.includes(problem.code)) return { result: [] };
    if (TOKEN_CODES.includes(problem.code) && tokenTries < 2) {
      tokenTries += 1;
      forgetToken(ctx.config, ctx.vars);
      attempt -= 1;
      continue; // eslint-disable-line no-continue
    }
    if (!AGAIN_CODES.includes(problem.code) || attempt >= waits.retry.length) throw refused(problem, req.path);
    await sleep(waits.retry[attempt] * 1000, ctx.signal); // eslint-disable-line no-await-in-loop
  }
}

// Times: Marketo's Asset API writes "2025-01-01T10:00:00Z+0000"; the zone is
// said twice, so the "+0000" is dropped. Without milliseconds for filters.
const marketoTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value);
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)Z[+-]0000$/.exec(s);
  return m ? `${m[1]}Z` : s;
};

const filterTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : marketoTime(value));
  return Number.isFinite(t) ? `${new Date(Math.floor(t / 1000) * 1000).toISOString().slice(0, 19)}Z` : null;
};

const withTimes = (record) => ({ ...record, createdAt: marketoTime(record.createdAt), updatedAt: marketoTime(record.updatedAt) });

const startOf = (start, config) => filterTime(start) || filterTime(config.start_date) || filterTime(new Date(Date.now() - 30 * DAY).toISOString());

// --- Asset API -------------------------------------------------------------

const assetLister = (path, { dated }) =>
  async function* read({ config, vars, start, send, signal }) {
    const ctx = { config, vars, send, signal };
    const since = dated ? filterTime(start) : null;
    const until = since ? filterTime(new Date().toISOString()) : null;
    for (let offset = 0; ; offset += ASSET_PAGE) {
      const body = await call(ctx, { path, query: { offset, maxReturn: ASSET_PAGE, earliestUpdatedAt: since, latestUpdatedAt: until } }, { empty: NOTHING_CODES }); // eslint-disable-line no-await-in-loop
      const rows = Array.isArray(body.result) ? body.result : [];
      for (const row of rows) yield withTimes(row);
      if (rows.length < ASSET_PAGE) return;
    }
  };

// --- Lead database -----------------------------------------------------------

async function* readActivityTypes({ config, vars, send, signal }) {
  const body = await call({ config, vars, send, signal }, { path: '/rest/v1/activities/types.json' });
  for (const type of body.result || []) yield type;
}

// "1, 2,12" -> [1, 2, 12]
const typeIdsOf = (text) => {
  const ids = String(text || '').split(/[\s,;]+/).filter(Boolean);
  const bad = ids.filter((id) => !/^\d+$/.test(id));
  if (bad.length) throw configError(`Activity type IDs are numbers (see the activity_types stream); "${bad.join('", "')}" is not.`);
  return [...new Set(ids.map(Number))];
};

// An activity with its attributes as an object, and its type's name.
const activityRow = (activity, names) => {
  const attributes = {};
  for (const a of activity.attributes || []) if (a && a.name !== undefined) attributes[a.name] = a.value === undefined ? null : a.value;
  return { ...activity, attributes, activityTypeName: names.get(Number(activity.activityTypeId)) ?? null };
};

async function* readActivities({ config, vars, start, send, signal }) {
  const ctx = { config, vars, send, signal };
  const typesBody = await call(ctx, { path: '/rest/v1/activities/types.json' });
  const names = new Map((typesBody.result || []).map((t) => [Number(t.id), t.name]));
  const ids = config.activity_type_ids ? typeIdsOf(config.activity_type_ids) : [...names.keys()].sort((a, b) => a - b);
  const since = startOf(start, config);
  for (let i = 0; i < ids.length; i += TYPES_PER_CALL) {
    const group = ids.slice(i, i + TYPES_PER_CALL).join(',');
    const tokenBody = await call(ctx, { path: '/rest/v1/activities/pagingtoken.json', query: { sinceDatetime: since } }); // eslint-disable-line no-await-in-loop
    let token = tokenBody.nextPageToken;
    for (;;) {
      const body = await call(ctx, { path: '/rest/v1/activities.json', query: { nextPageToken: token, activityTypeIds: group, batchSize: LEAD_PAGE } }); // eslint-disable-line no-await-in-loop
      for (const activity of body.result || []) yield activityRow(activity, names);
      if (!body.moreResult || !body.nextPageToken) break;
      if (body.nextPageToken === token) throw new Error(`Marketo gave the same activities page token twice (types ${group}); stopped to avoid reading the same page forever`);
      token = body.nextPageToken;
    }
  }
}

async function* readListMembers({ config, vars, slice, send, signal }) {
  const ctx = { config, vars, send, signal };
  const listId = slice.parent.id;
  let token = null;
  for (;;) {
    const body = await call(ctx, { path: `/rest/v1/lists/${listId}/leads.json`, query: { batchSize: LEAD_PAGE, fields: 'id,email,firstName,lastName,createdAt,updatedAt', nextPageToken: token } }, { empty: NOTHING_CODES }); // eslint-disable-line no-await-in-loop
    const rows = body.result || [];
    for (const lead of rows) yield lead;
    if (!rows.length || !body.nextPageToken || body.moreResult === false || body.nextPageToken === token) return;
    token = body.nextPageToken;
  }
}

// --- Bulk lead export ----------------------------------------------------------

// RFC 4180 CSV, as Marketo writes its export files: a header row, then rows;
// fields with commas, quotes or line breaks in double quotes.
const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const s = String(text || '').replace(/^\uFEFF/, '');
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; } // eslint-disable-line no-continue
        quoted = false;
      } else field += c;
      i += 1;
      continue; // eslint-disable-line no-continue
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; } // eslint-disable-line brace-style
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      field = '';
    } else field += c;
    i += 1;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); } // eslint-disable-line brace-style
  return rows;
};

// A CSV value as its field's type (Marketo writes an empty value as null).
const typed = (value, dataType) => {
  if (value === undefined || value === null || value === 'null' || value === '') return null;
  const type = String(dataType || '').toLowerCase();
  if (type === 'integer') return Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : value;
  if (['float', 'currency', 'percent', 'score'].includes(type)) return Number.isFinite(Number(value)) ? Number(value) : value;
  if (type === 'boolean') return ['true', '1', 'yes'].includes(String(value).toLowerCase()) ? true : ['false', '0', 'no'].includes(String(value).toLowerCase()) ? false : value;
  return value;
};

// Lead fields by REST name: { name: dataType }.
const leadFieldsOf = async (ctx) => {
  const body = await call(ctx, { path: '/rest/v1/leads/describe.json' });
  const out = new Map();
  for (const f of body.result || []) {
    const name = f && f.rest && f.rest.name;
    if (name) out.set(name, f.dataType);
  }
  return out;
};

const firstResult = (body, what) => {
  const r = Array.isArray(body.result) ? body.result[0] : null;
  if (!r) throw new Error(`Marketo's answer to ${what} had no result`);
  return r;
};

// One export job, start to end: the CSV text (null when it has no rows).
async function exportLeads(ctx, job, logger) {
  const created = firstResult(await call(ctx, { method: 'POST', path: '/bulk/v1/leads/export/create.json', json: job }), 'creating a lead export');
  const id = created.exportId;
  for (let tries = 0; ; tries += 1) {
    try {
      await call(ctx, { method: 'POST', path: `/bulk/v1/leads/export/${id}/enqueue.json` }); // eslint-disable-line no-await-in-loop
      break;
    } catch (error) {
      // 1029: the queue is full (other exports, ours or other apps'); wait.
      if (!/answered 1029 Too many jobs in queue/i.test(error.message) || tries >= waits.queueRetries) throw error;
      if (logger && logger.info) logger.info(`Marketo's bulk export queue is full; waiting ${waits.poll} s`);
      await sleep(waits.poll * 1000, ctx.signal); // eslint-disable-line no-await-in-loop
    }
  }
  for (let polls = 0; ; polls += 1) {
    const status = firstResult(await call(ctx, { path: `/bulk/v1/leads/export/${id}/status.json` }), 'a lead export status'); // eslint-disable-line no-await-in-loop
    if (status.status === 'Completed') {
      if (Number(status.numberOfRecords) === 0) return null;
      break;
    }
    if (['Failed', 'Canceled', 'Cancelled'].includes(status.status)) throw new Error(`Marketo's lead export ${id} ended ${status.status}${status.errorMsg ? `: ${status.errorMsg}` : ''}`);
    if (polls >= waits.maxPolls) throw new Error(`Marketo's lead export ${id} was still ${status.status} after ${Math.round((waits.maxPolls * waits.poll) / 60)} minutes`);
    await sleep(waits.poll * 1000, ctx.signal); // eslint-disable-line no-await-in-loop
  }
  const file = await ctx.send({ path: `/bulk/v1/leads/export/${id}/file.json`, headers: { accept: 'text/csv' } });
  if (file.body && typeof file.body === 'object') throw refused(errorOf(file.body), `/bulk/v1/leads/export/${id}/file.json`);
  return typeof file.body === 'string' ? file.body : '';
}

async function* readLeads({ config, vars, start, send, signal, logger }) {
  const ctx = { config, vars, send, signal };
  const described = await leadFieldsOf(ctx);
  const extras = String(config.lead_fields || '').split(/[\s,;]+/).filter(Boolean);
  const unknown = extras.filter((f) => !described.has(f));
  if (unknown.length) throw configError(`Marketo has no lead field with the REST API name "${unknown.join('", "')}". Use the names in Admin → Field Management → Export Field Names (the REST API Name column).`);
  const fields = [...new Set(['id', ...STANDARD_LEAD_FIELDS.filter((f) => described.has(f)), ...extras])];
  const filter = config.lead_filter === 'createdAt' ? 'createdAt' : 'updatedAt';
  const from = Date.parse(startOf(start, config));
  const to = Math.floor(Date.now() / 1000) * 1000;
  for (let a = from; a < to; a += WINDOW_DAYS * DAY) {
    const b = Math.min(a + WINDOW_DAYS * DAY, to);
    const job = { fields, format: 'CSV', filter: { [filter]: { startAt: filterTime(new Date(a).toISOString()), endAt: filterTime(new Date(b).toISOString()) } } };
    const csv = await exportLeads(ctx, job, logger); // eslint-disable-line no-await-in-loop
    if (!csv) continue; // eslint-disable-line no-continue
    const [header, ...rows] = parseCsv(csv);
    for (const values of rows) {
      const lead = {};
      header.forEach((name, i) => { lead[name] = typed(values[i], described.get(name)); });
      const extra = {};
      for (const f of extras) extra[f] = lead[f] ?? null;
      yield { ...lead, extraFields: extra };
    }
  }
}

// --- Test source -----------------------------------------------------------------

const checkProblem = (response, host) => {
  const { code, message } = errorOf(response);
  if (code === '603') return `Marketo signed in at ${host}, but refused to read (603 ${message}). Give the API-only user's role the read-only permissions in the README, and check the IP restrictions in Admin → Web Services.`;
  if (code === '607') return `Marketo's daily API quota is used up (607 ${message}); it resets at midnight US Central time.`;
  if (TOKEN_CODES.includes(code)) return `Marketo refused the access token (${code} ${message}). Check the client ID and secret.`;
  return `Marketo answered ${code} ${message}.`;
};

// Not hooks: tests shorten the waits and forget access tokens.
const setWaits = (next) => {
  waits = { ...waits, ...next };
};
const forgetAccessTokens = () => sessions.clear();

module.exports = {
  marketoAuth,
  readLeads,
  readActivityTypes,
  readActivities,
  readPrograms: assetLister('/rest/asset/v1/programs.json', { dated: true }),
  readSmartCampaigns: assetLister('/rest/asset/v1/smartCampaigns.json', { dated: true }),
  readStaticLists: assetLister('/rest/asset/v1/staticLists.json', { dated: false }),
  readEmails: assetLister('/rest/asset/v1/emails.json', { dated: true }),
  readEmailTemplates: assetLister('/rest/asset/v1/emailTemplates.json', { dated: false }),
  readListMembers,
  checkProblem,
  marketoTime,
  filterTime,
  parseCsv,
  typed,
  typeIdsOf,
  setWaits,
  forgetAccessTokens,
  STANDARD_LEAD_FIELDS,
  WINDOW_DAYS,
};
