'use strict';
// Web API helpers for source connectors that read a SaaS app over HTTPS:
// requests with retries, sign-in tokens (an OAuth refresh token, a Google
// service account key) and date windows for incremental reads. Connectors
// get it as inlet.kit.http. Written for Inlet from scratch, on Node's own
// fetch and crypto, so a connector bundles no HTTP or auth library.
//
// For tests against recorded API responses, INLET_HTTP_REDIRECT can hold a
// JSON object that sends an origin elsewhere, for example
//   {"https://api.stripe.com": "http://127.0.0.1:5101"}
// It is read on every request and does nothing when it is not set.

const crypto = require('node:crypto');
const { FailureType } = require('./protocol');

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal && signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

class HttpError extends Error {
  constructor(text, { status, body, url, failureType } = {}) {
    super(text);
    this.name = 'HttpError';
    this.status = status;
    this.body = body;
    this.url = url;
    this.failureType = failureType || (status === 401 || status === 403 || status === 404 ? FailureType.CONFIG_ERROR : status === 429 || status >= 500 ? FailureType.TRANSIENT_ERROR : FailureType.SYSTEM_ERROR);
  }
}

const redirects = () => {
  const raw = process.env.INLET_HTTP_REDIRECT;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    return null;
  }
};

// The URL a request goes to, after INLET_HTTP_REDIRECT.
const resolveUrl = (url) => {
  const map = redirects();
  if (!map) return url;
  const u = new URL(url);
  const to = map[u.origin];
  if (!to) return url;
  const t = new URL(to);
  u.protocol = t.protocol;
  u.host = t.host;
  if (t.pathname && t.pathname !== '/') u.pathname = t.pathname.replace(/\/$/, '') + u.pathname;
  return u.toString();
};

const withQuery = (url, query) => {
  if (!query) return url;
  const u = new URL(url);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((item) => u.searchParams.append(k, String(item)));
    else u.searchParams.set(k, String(v));
  }
  return u.toString();
};

// How long to wait before retry number `attempt` (1, 2, ...): Retry-After
// when the server sends it, else 1s, 2s, 4s ... up to a minute, with jitter.
const retryDelay = (attempt, response, base = 1000) => {
  const header = response && response.headers && response.headers.get && response.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 120000);
    const at = Date.parse(header);
    if (Number.isFinite(at)) return Math.max(0, Math.min(at - Date.now(), 120000));
  }
  return Math.min(base * 2 ** (attempt - 1), 60000) * (0.75 + Math.random() * 0.5);
};

// Sends a request and returns { status, headers, body }, where body is the
// parsed JSON when the response is JSON and the text otherwise.
//
// options: method, url, query (object; arrays repeat the key), headers,
//   json (a body sent as JSON), form (a body sent as a web form), body,
//   retries (default 5), timeoutMs (default 60s), signal,
//   retryOn(response, body) -> true to retry a response that is not a 429/5xx
//   (an API that reports rate limits in a 400, for example),
//   errorText(status, body) -> the message for a failed request,
//   ok(status) -> whether a status counts as success (default 2xx).
const request = async (options) => {
  const { method = 'GET', retries = 5, timeoutMs = 60000, signal, retryOn, errorText, ok = (s) => s >= 200 && s < 300, retryBaseMs = 1000 } = options;
  const target = resolveUrl(withQuery(options.url, options.query));
  const headers = { accept: 'application/json', ...(options.headers || {}) };
  let body = options.body;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    headers['content-type'] = 'application/json';
  } else if (options.form !== undefined) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(options.form)) if (v !== undefined && v !== null) params.append(k, String(v));
    body = params.toString();
    headers['content-type'] = 'application/x-www-form-urlencoded';
  }
  let attempt = 0;
  for (;;) {
    attempt += 1;
    let response;
    let parsed;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      response = await fetch(target, { method, headers, body, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }); // eslint-disable-line no-await-in-loop
      const text = await response.text(); // eslint-disable-line no-await-in-loop
      const type = response.headers.get('content-type') || '';
      if (text && (type.includes('json') || /^[[{]/.test(text.trim()))) {
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          parsed = text;
        }
      } else parsed = text;
    } catch (error) {
      if (signal && signal.aborted) throw error;
      if (attempt > retries) {
        throw new HttpError(`${method} ${new URL(options.url).host}: ${error.cause && error.cause.message ? error.cause.message : error.message}`, { url: options.url, failureType: FailureType.TRANSIENT_ERROR });
      }
      await sleep(retryDelay(attempt, null, retryBaseMs), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    if (ok(response.status)) return { status: response.status, headers: response.headers, body: parsed };
    const retryable = response.status === 429 || response.status >= 500 || (retryOn && retryOn(response, parsed));
    if (retryable && attempt <= retries) {
      await sleep(retryDelay(attempt, response, retryBaseMs), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    const detail = errorText ? errorText(response.status, parsed) : typeof parsed === 'string' ? parsed.slice(0, 300) : JSON.stringify(parsed).slice(0, 300);
    throw new HttpError(`${new URL(options.url).host} answered ${response.status}${detail ? `: ${detail}` : ''}`, { status: response.status, body: parsed, url: options.url });
  }
};

// An access token from an OAuth 2.0 refresh token, kept until a minute
// before it runs out. Returns async () => token; call .reset() to force a
// new one (after a 401, for example).
const refreshTokenAuth = ({ tokenUrl, clientId, clientSecret, refreshToken, extra = {}, errorText, onToken }) => {
  let token = null;
  let until = 0;
  const get = async () => {
    if (token && Date.now() < until) return token;
    const res = await request({
      method: 'POST',
      url: tokenUrl,
      form: { grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, ...extra },
      retries: 2,
      errorText: errorText || ((status, body) => (body && (body.error_description || body.error)) || ''),
    }).catch((error) => {
      if (error.status === 400 || error.status === 401) {
        error.failureType = FailureType.CONFIG_ERROR;
        const detail = (errorText || ((s, b) => (b && (b.error_description || b.error)) || ''))(error.status, error.body);
        error.message = `The sign-in was refused${detail ? `: ${String(detail).replace(/[.\s]+$/, '')}` : ` (${error.status})`}. Check the client ID, client secret and refresh token.`;
      }
      throw error;
    });
    token = res.body.access_token;
    until = Date.now() + Math.max(60, Number(res.body.expires_in || 3600) - 60) * 1000;
    if (onToken) onToken(res.body);
    return token;
  };
  get.reset = () => {
    token = null;
    until = 0;
  };
  return get;
};

const base64url = (data) => Buffer.from(data).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

// A signed JWT (RS256) for a Google service account: the assertion its
// token endpoint exchanges for an access token.
const serviceAccountAssertion = ({ clientEmail, privateKey, scopes, tokenUri = 'https://oauth2.googleapis.com/token', subject, now = Date.now() }) => {
  const iat = Math.floor(now / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = { iss: clientEmail, scope: [].concat(scopes).join(' '), aud: tokenUri, iat, exp: iat + 3600, ...(subject ? { sub: subject } : {}) };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(privateKey);
  return `${unsigned}.${base64url(signature)}`;
};

// Reads a Google service account key (the JSON file Google gives) and checks
// that it is one.
const parseServiceAccountKey = (text) => {
  let key;
  try {
    key = typeof text === 'string' ? JSON.parse(text) : text;
  } catch (error) {
    const e = new Error('The service account key is not valid JSON. Paste the whole key file.');
    e.failureType = FailureType.CONFIG_ERROR;
    throw e;
  }
  if (!key || !key.client_email || !key.private_key) {
    const e = new Error('The service account key has no client_email or private_key. Paste the whole JSON key file.');
    e.failureType = FailureType.CONFIG_ERROR;
    throw e;
  }
  return key;
};

// An access token for a Google service account key, as refreshTokenAuth.
const serviceAccountAuth = ({ key, scopes, subject }) => {
  const parsed = parseServiceAccountKey(key);
  const tokenUri = parsed.token_uri || 'https://oauth2.googleapis.com/token';
  let token = null;
  let until = 0;
  const get = async () => {
    if (token && Date.now() < until) return token;
    const assertion = serviceAccountAssertion({ clientEmail: parsed.client_email, privateKey: parsed.private_key, scopes, tokenUri, subject });
    const res = await request({
      method: 'POST',
      url: tokenUri,
      form: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion },
      retries: 2,
      errorText: (status, body) => (body && (body.error_description || body.error)) || '',
    }).catch((error) => {
      if (error.status === 400 || error.status === 401) {
        error.failureType = FailureType.CONFIG_ERROR;
        const detail = (error.body && (error.body.error_description || error.body.error)) || '';
        error.message = `Google refused the service account key${detail ? `: ${detail}` : ` (${error.status})`}.`;
      }
      throw error;
    });
    token = res.body.access_token;
    until = Date.now() + Math.max(60, Number(res.body.expires_in || 3600) - 60) * 1000;
    return token;
  };
  get.reset = () => {
    token = null;
    until = 0;
  };
  get.clientEmail = parsed.client_email;
  return get;
};

// ------------------------------------------------------------------ dates

const DAY = 86400000;
const isoDay = (date) => new Date(date).toISOString().slice(0, 10);
const parseDay = (text) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text || ''))) return null;
  const t = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(t) ? t : null;
};
const addDays = (day, n) => isoDay(parseDay(day) + n * DAY);

// Day windows [{ start, end }] (inclusive days, as YYYY-MM-DD) from `start`
// to `end`, `days` long each.
const dayWindows = (start, end, days = 1) => {
  const out = [];
  let from = parseDay(start);
  const last = parseDay(end);
  if (from === null || last === null) return out;
  while (from <= last) {
    const to = Math.min(from + (days - 1) * DAY, last);
    out.push({ start: isoDay(from), end: isoDay(to) });
    from = to + DAY;
  }
  return out;
};

// The first day an incremental report read starts from: the saved day minus
// the lookback (reports change for a while after the day: late conversions,
// attribution), but never before the start date.
const reportStartDay = ({ savedDay, startDate, lookbackDays = 0 }) => {
  if (!savedDay) return startDate;
  const back = addDays(savedDay, -Math.max(0, lookbackDays));
  return parseDay(back) < parseDay(startDate) ? startDate : back;
};

// A config error, for a setting the user can fix.
const configError = (text) => {
  const e = new Error(text);
  e.failureType = FailureType.CONFIG_ERROR;
  return e;
};

module.exports = {
  HttpError,
  request,
  resolveUrl,
  withQuery,
  retryDelay,
  refreshTokenAuth,
  serviceAccountAuth,
  serviceAccountAssertion,
  parseServiceAccountKey,
  configError,
  sleep,
  isoDay,
  parseDay,
  addDays,
  dayWindows,
  reportStartDay,
  DAY,
};
