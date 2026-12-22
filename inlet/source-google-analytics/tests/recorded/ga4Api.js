'use strict';
// Recorded Google Analytics Data API (v1beta) for the tests: Google's OAuth
// token endpoint (a refresh token, or a service account's signed JWT, whose
// signature is checked against the test key's public half), a property's
// metadata (dimensions and metrics with their types, one custom dimension
// and one custom metric), and runReport answering in the documented shape
// (dimensionHeaders, metricHeaders with types, rows of string values, dates
// as YYYYMMDD, rowCount, limit/offset). Two properties with data from
// 2026-10-01 to today. Not captured from a real property.

const crypto = require('node:crypto');

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const PROPERTIES = ['123456789', '987654321'];
const CLIENT = { id: 'recorded.apps.googleusercontent.com', secret: 'GOCSPX-recorded', refresh: '1//recorded-ga4' };

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERVICE_ACCOUNT = {
  type: 'service_account',
  project_id: 'rosetta-recorded',
  private_key_id: 'recorded',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'inlet-reader@rosetta-recorded.iam.gserviceaccount.com',
  client_id: '100000000000000000001',
  token_uri: 'https://oauth2.googleapis.com/token',
};

// Values of each dimension; a report has every combination of its dimensions' values each day.
const VALUES = {
  sessionSource: ['google', '(direct)', 'facebook.com', 'newsletter'],
  sessionMedium: ['organic', 'cpc'],
  sessionCampaignName: ['(organic)', 'winter_sale'],
  hostName: ['shop.example.com'],
  pagePath: ['/', '/products', '/products/blue-chair', '/cart', '/checkout', '/blog/winter'],
  deviceCategory: ['desktop', 'mobile', 'tablet'],
  operatingSystem: ['Windows', 'Android'],
  browser: ['Chrome', 'Safari'],
  country: ['North Macedonia', 'Albania', 'Germany'],
  region: ['(not set)'],
  city: ['Skopje', 'Tirana'],
  eventName: ['page_view', 'session_start', 'add_to_cart', 'purchase', 'first_visit'],
  landingPage: ['/', '/products', '/blog/winter'],
  'customEvent:plan': ['free', 'pro'],
};
const METRICS = {
  totalUsers: 'TYPE_INTEGER', activeUsers: 'TYPE_INTEGER', newUsers: 'TYPE_INTEGER', sessions: 'TYPE_INTEGER', engagedSessions: 'TYPE_INTEGER', screenPageViews: 'TYPE_INTEGER', eventCount: 'TYPE_INTEGER',
  keyEvents: 'TYPE_FLOAT', totalRevenue: 'TYPE_CURRENCY', averageSessionDuration: 'TYPE_SECONDS', engagementRate: 'TYPE_FLOAT', userEngagementDuration: 'TYPE_SECONDS', bounceRate: 'TYPE_FLOAT', eventValue: 'TYPE_FLOAT', eventCountPerUser: 'TYPE_FLOAT',
  'customEvent:credits_used': 'TYPE_INTEGER',
};

const daysBetween = (start, end) => {
  const out = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += DAY) out.push(iso(t));
  return out;
};
const combos = (dims) => dims.reduce((acc, d) => acc.flatMap((c) => (VALUES[d] || ['x']).map((v) => [...c, v])), [[]]);

const metricValue = (name, type, seed) => {
  const n = seed % 997;
  if (type === 'TYPE_INTEGER') return String(1 + (n % 400));
  if (name === 'engagementRate' || name === 'bounceRate') return String(((n % 100) / 100).toFixed(6));
  return String(((n * 1.37) % 900).toFixed(4));
};

const verifyJwt = (assertion) => {
  const [h, c, sig] = String(assertion || '').split('.');
  if (!sig) return null;
  const ok = crypto.createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, 'base64url'));
  if (!ok) return null;
  return JSON.parse(Buffer.from(c, 'base64url').toString());
};

const googleError = (code, status, message) => ({ status: code, json: { error: { code, message, status } } });

const createGa4Api = () => {
  let bump = {};
  const tokens = new Set();
  let issued = 0;
  const token = (req) => {
    const b = req.body || {};
    if (b.grant_type === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
      const claims = verifyJwt(b.assertion);
      if (!claims) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } };
      if (claims.iss !== SERVICE_ACCOUNT.client_email || !String(claims.scope).includes('analytics.readonly')) return { status: 400, json: { error: 'invalid_scope', error_description: 'Invalid OAuth scope or ID token audience provided.' } };
    } else if (b.grant_type === 'refresh_token') {
      if (b.client_id !== CLIENT.id || b.client_secret !== CLIENT.secret) return { status: 401, json: { error: 'invalid_client', error_description: 'Unauthorized' } };
      if (b.refresh_token !== CLIENT.refresh) return { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };
    } else return { status: 400, json: { error: 'unsupported_grant_type' } };
    issued += 1;
    const t = `ya29.ga4recorded${issued}`;
    tokens.add(t);
    return { json: { access_token: t, expires_in: 3599, token_type: 'Bearer' } };
  };
  const data = (req) => {
    if (!tokens.has((req.headers.authorization || '').replace(/^Bearer /, ''))) return googleError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials. Expected OAuth 2 access token.');
    let m = /^\/v1beta\/properties\/(\d+)\/metadata$/.exec(req.path);
    if (m) {
      if (!PROPERTIES.includes(m[1])) return googleError(403, 'PERMISSION_DENIED', 'User does not have sufficient permissions for this property.');
      return { json: { name: `properties/${m[1]}/metadata`, dimensions: Object.keys(VALUES).concat(['date']).map((apiName) => ({ apiName, uiName: apiName, customDefinition: apiName.startsWith('customEvent:') })), metrics: Object.entries(METRICS).map(([apiName, type]) => ({ apiName, uiName: apiName, type, customDefinition: apiName.startsWith('customEvent:') })) } };
    }
    m = /^\/v1beta\/properties\/(\d+):runReport$/.exec(req.path);
    if (!m) return googleError(404, 'NOT_FOUND', 'Not found');
    const property = m[1];
    if (!PROPERTIES.includes(property)) return googleError(403, 'PERMISSION_DENIED', 'User does not have sufficient permissions for this property. To learn more about Property ID, see https://developers.google.com/analytics/devguides/reporting/data/v1/property-id.');
    const body = req.body || {};
    const dims = (body.dimensions || []).map((d) => d.name);
    const mets = (body.metrics || []).map((x) => x.name);
    const unknown = [...dims.filter((d) => d !== 'date' && !VALUES[d]), ...mets.filter((x) => !METRICS[x])];
    if (unknown.length) return googleError(400, 'INVALID_ARGUMENT', `Field ${unknown[0]} is not a valid dimension or metric.`);
    if (dims.length > 9 || mets.length > 10) return googleError(400, 'INVALID_ARGUMENT', 'Too many dimensions or metrics.');
    const range = (body.dateRanges || [])[0] || {};
    const rel = (v) => (v === 'today' ? iso(Date.now()) : v === 'yesterday' ? iso(Date.now() - DAY) : v);
    const rows = [];
    for (const day of daysBetween(rel(range.startDate), rel(range.endDate))) {
      if (day < '2026-10-01') continue; // eslint-disable-line no-continue
      for (const combo of combos(dims.filter((d) => d !== 'date'))) {
        const values = [];
        let ci = 0;
        for (const d of dims) values.push(d === 'date' ? day.replace(/-/g, '') : combo[ci++]); // eslint-disable-line no-plusplus
        const seed = [...`${property}${day}${values.join('|')}`].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) % 1000003, 7) + (bump[`${property}|${day}`] || 0);
        rows.push({ dimensionValues: values.map((value) => ({ value })), metricValues: mets.map((x) => ({ value: metricValue(x, METRICS[x], seed) })) });
      }
    }
    const offset = Number(body.offset || 0);
    const limit = Math.min(Number(body.limit || 10000), 250000);
    return {
      json: {
        dimensionHeaders: dims.map((name) => ({ name })),
        metricHeaders: mets.map((name) => ({ name, type: METRICS[name] })),
        rows: rows.slice(offset, offset + limit),
        rowCount: rows.length,
        metadata: { currencyCode: 'EUR', timeZone: 'Europe/Skopje' },
        kind: 'analyticsData#runReport',
      },
    };
  };
  return {
    serviceAccount: SERVICE_ACCOUNT,
    client: CLIENT,
    origins: { 'https://oauth2.googleapis.com': token, 'https://analyticsdata.googleapis.com': data },
    // Yesterday's numbers change as GA4 finishes processing it.
    advance: () => {
      for (const p of PROPERTIES) bump[`${p}|${iso(Date.now() - DAY)}`] = 11;
    },
    // Rows of a report over days, for both properties.
    count: (dims, start, end) => PROPERTIES.length * daysBetween(start, end).length * combos(dims.filter((d) => d !== 'date')).length,
    reset: () => {
      bump = {};
    },
    PROPERTIES,
  };
};

module.exports = { createGa4Api, PROPERTIES, CLIENT };
