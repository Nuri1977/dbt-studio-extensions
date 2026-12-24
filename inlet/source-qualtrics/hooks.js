'use strict';
// Code the Qualtrics config cannot say on its own.
//
// qualtricsAuth, the sign-in: an API token goes in the X-API-TOKEN header,
// as Qualtrics documents. An OAuth client gets an access token from the
// datacenter's token endpoint (POST https://<host>/oauth2/token with
// grant_type=client_credentials and the scopes, the client ID and secret as
// HTTP Basic), sent as "Authorization: Bearer". A token lasts an hour, so it
// is kept (less a minute) and shared by every sync with the same settings.
//
// readResponses: Qualtrics gives a survey's responses only as an export job
// (the Surveys Response Import/Export API): POST
// /surveys/{id}/export-responses with format json, sorted and filtered by
// last modified date (startDate inclusive, endDate exclusive), then GET
// /surveys/{id}/export-responses/{progressId} until its status is complete
// (or failed), then GET /surveys/{id}/export-responses/{fileId}/file. The
// file is a zip archive (Qualtrics' default, and what it advises for all but
// small exports) holding one JSON file, { responses: [...] }. The core reads
// answers as text, which would spoil a zip's bytes, so the file is fetched
// here, with the same sign-in, retrying 429 and 5xx the core's way, and
// unpacked with Node's own zlib.

const crypto = require('node:crypto');
const zlib = require('node:zlib');

// Seconds between progress checks: quick at first, then every 10 seconds;
// 720 checks (about two hours) at most.
let waits = { poll: [1, 2, 3, 5, 5], every: 10, maxPolls: 720 };

const sessions = new Map(); // OAuth access tokens, by settings

const configError = (message, status) => {
  const error = new Error(message);
  error.failureType = 'config_error';
  if (status) error.status = status;
  return error;
};

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason || new Error('aborted'));
    const timer = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason || new Error('aborted')); }, { once: true });
    return undefined;
  });

const text = (v) => String(v === undefined || v === null ? '' : v).trim();

// auth hook: { headers }.
const qualtricsAuth = async (scope, { http }) => {
  const { config, vars } = scope;
  const c = config.credentials || {};
  if ((c.auth_type || 'api_token') === 'api_token') return { headers: { 'X-API-TOKEN': text(c.api_token) } };
  const id = text(c.client_id);
  const secret = text(c.client_secret);
  const scopes = text(c.scope);
  const name = crypto.createHash('sha256').update(`${vars.host}|${id}|${secret}|${scopes}`).digest('hex').slice(0, 32);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  let res;
  try {
    res = await http.request({
      method: 'POST',
      url: `https://${vars.host}/oauth2/token`,
      form: { grant_type: 'client_credentials', ...(scopes ? { scope: scopes } : {}) },
      headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
      retries: 2,
      errorText: (status, body) => (body && (body.error_description || body.error)) || '',
    });
  } catch (error) {
    const detail = error.body && (error.body.error_description || error.body.error);
    if (error.status === 400 || error.status === 401) throw configError(`Qualtrics (${vars.host}) refused the OAuth client${detail ? ` (${detail})` : ''}. Check the client ID and secret, that the client has the client credentials grant and the scopes asked for, and that it was made on this datacenter.`);
    if (error.status === 404) throw configError(`There is no Qualtrics token endpoint at ${vars.host}; check the datacenter ID.`, 404);
    throw error;
  }
  const body = res.body || {};
  if (!body.access_token) throw configError(`Qualtrics (${vars.host}) gave no access token${body.error ? ` (${body.error_description || body.error})` : ''}. Check the OAuth client.`);
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// A time as Qualtrics' export filters take it: YYYY-MM-DDTHH:MM:SSZ.
const exportTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value);
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  return Number.isFinite(t) ? `${new Date(Math.floor(t / 1000) * 1000).toISOString().slice(0, 19)}Z` : null;
};

// ------------------------------------------------------------------- zip

// The entries of a zip archive: [{ name, data }] (stored and deflated
// entries, read from the central directory, so data descriptors are fine).
const unzip = (buf) => {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('the export file is not a zip archive');
  const count = buf.readUInt16LE(end + 10);
  let offset = buf.readUInt32LE(end + 16);
  const out = [];
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('the export zip has a broken central directory');
    const method = buf.readUInt16LE(offset + 10);
    const compressed = buf.readUInt32LE(offset + 20);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const local = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue; // eslint-disable-line no-continue
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`the export zip entry ${name} has no local header`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compressed);
    if (method === 0) out.push({ name, data: raw });
    else if (method === 8) out.push({ name, data: zlib.inflateRawSync(raw) });
    else throw new Error(`the export zip entry ${name} uses compression method ${method}, which is not read`);
  }
  return out;
};

// The export file's text: the JSON file inside the zip, or the file itself
// when Qualtrics sent it uncompressed.
const fileText = (buf) => {
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
    const entries = unzip(buf);
    const entry = entries.find((e) => /\.json$/i.test(e.name)) || entries[0];
    if (!entry) throw new Error('the export zip is empty');
    return entry.data.toString('utf8');
  }
  return buf.toString('utf8');
};

// ------------------------------------------------------------------- responses

const errorTextOf = (body) => {
  if (!body) return '';
  if (typeof body === 'string') return body.slice(0, 300);
  return (body.meta && body.meta.error && body.meta.error.errorMessage) || body.error_description || body.error || '';
};

async function download(url, { config, vars, http, signal }) {
  for (let attempt = 1; ; attempt += 1) {
    const { headers } = await qualtricsAuth({ config, vars }, { http }); // eslint-disable-line no-await-in-loop
    let response;
    try {
      response = await fetch(http.resolveUrl(url), { headers: { ...headers, accept: 'application/octet-stream, application/zip, application/json' }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(600000)]) : AbortSignal.timeout(600000) }); // eslint-disable-line no-await-in-loop
    } catch (error) {
      if ((signal && signal.aborted) || attempt > 5) throw new http.HttpError(`GET ${new URL(url).host}: ${error.cause && error.cause.message ? error.cause.message : error.message}`, { url, failureType: 'transient_error' });
      await http.sleep(http.retryDelay(attempt, null), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    if (response.ok) return Buffer.from(await response.arrayBuffer()); // eslint-disable-line no-await-in-loop
    if ((response.status === 429 || response.status >= 500) && attempt <= 5) {
      await response.arrayBuffer().catch(() => null); // eslint-disable-line no-await-in-loop
      await http.sleep(http.retryDelay(attempt, response), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    const raw = await response.text().catch(() => ''); // eslint-disable-line no-await-in-loop
    let body = raw;
    try { body = JSON.parse(raw); } catch (e) { /* text */ }
    const detail = errorTextOf(body);
    throw new http.HttpError(`${new URL(url).host} answered ${response.status} for a response export file${detail ? `: ${detail}` : ''}`, { status: response.status, body, url });
  }
}

const pollDelay = (n) => (n < waits.poll.length ? waits.poll[n] : waits.every) * 1000;

async function* readResponses({ config, vars, start, slice, send, signal, logger, http }) {
  const surveyId = slice.parent.id;
  const base = `/surveys/${encodeURIComponent(surveyId)}/export-responses`;
  const job = { format: 'json', compress: true, sortByLastModifiedDate: true, endDate: exportTime(new Date().toISOString()) };
  const since = exportTime(start);
  if (since) job.startDate = since;
  const started = await send({ method: 'POST', path: base, json: job });
  const progressId = started.body && started.body.result && started.body.result.progressId;
  if (!progressId) throw new Error(`Qualtrics started no response export for survey ${surveyId} (no progressId in its answer)`);
  let fileId = null;
  for (let n = 0; ; n += 1) {
    const res = await send({ path: `${base}/${encodeURIComponent(progressId)}` }); // eslint-disable-line no-await-in-loop
    const result = (res.body && res.body.result) || {};
    if (result.status === 'complete') {
      fileId = result.fileId;
      break;
    }
    if (result.status === 'failed') {
      const requestId = res.body && res.body.meta && res.body.meta.requestId;
      throw new Error(`Qualtrics' response export of survey ${surveyId} failed${requestId ? ` (request ${requestId}; give this to Qualtrics Support if it keeps failing)` : ''}`);
    }
    if (n >= waits.maxPolls) throw new Error(`Qualtrics' response export of survey ${surveyId} was still ${result.status || 'running'} (${result.percentComplete ?? 0}%) after ${waits.maxPolls} checks`);
    if (n === 5 && logger && logger.info) logger.info(`Waiting for Qualtrics' response export of survey ${surveyId} (${result.percentComplete ?? 0}%)`);
    await sleep(pollDelay(n), signal); // eslint-disable-line no-await-in-loop
  }
  if (!fileId) throw new Error(`Qualtrics' response export of survey ${surveyId} completed without a fileId`);
  const buf = await download(`https://${vars.host}/API/v3${base}/${encodeURIComponent(fileId)}/file`, { config, vars, http, signal });
  let parsed;
  try {
    parsed = JSON.parse(fileText(buf));
  } catch (error) {
    throw new Error(`Qualtrics' response export file of survey ${surveyId} could not be read: ${error.message}`);
  }
  for (const response of (parsed && parsed.responses) || []) yield response;
}

// Not hooks: tests shorten the waits and forget access tokens.
const setWaits = (next) => {
  waits = { ...waits, ...next };
};
const forgetAccessTokens = () => sessions.clear();

module.exports = {
  qualtricsAuth,
  readResponses,
  exportTime,
  unzip,
  fileText,
  setWaits,
  forgetAccessTokens,
};
