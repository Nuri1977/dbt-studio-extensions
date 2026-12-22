'use strict';
// Recorded Google Search Console API for the tests, written from the Search
// Console API reference (webmasters v3 at www.googleapis.com/webmasters/v3):
// three properties (one unverified), their sitemaps, and search performance
// served the way the endpoints answer: sites.list as { siteEntry }, sitemaps
// as { sitemap } with counts as int64 text, and searchAnalytics.query as a
// POST of { startDate, endDate, dimensions, type, dataState, rowLimit (at most
// 25,000), startRow } answered with { rows: [{ keys, clicks, impressions, ctr,
// position }], responseAggregationType } (sorted by date when grouped by
// date, then by clicks; no position for Discover and Google News; only final
// days, two to three days behind, unless dataState is all, which adds the
// fresh days and metadata.first_incomplete_date), refused properties and
// tokens as Google's JSON errors, one 429; plus Google's token endpoint for a
// service account's signed JWT (checked against the throwaway key's public
// half) or a refresh token. Not captured from a real account.

const crypto = require('node:crypto');

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const CLIENT = { id: 'recorded-gsc.apps.googleusercontent.com', secret: 'recorded-gsc-secret', refresh: 'recorded-gsc-refresh-token' };
// A key pair made for this test run only.
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERVICE_ACCOUNT = {
  type: 'service_account',
  project_id: 'rosetta-recorded',
  private_key_id: 'recorded',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'inlet-search@rosetta-recorded.iam.gserviceaccount.com',
  client_id: '100000000000000000003',
  token_uri: 'https://oauth2.googleapis.com/token',
};
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TYPES = ['web', 'image', 'video', 'news', 'discover', 'googleNews', 'webMultimodal'];
const DIMENSIONS = ['date', 'query', 'page', 'country', 'device', 'searchAppearance', 'hour'];
const COUNTRIES = ['usa', 'mkd', 'deu', 'alb', 'srb', 'gbr', 'fra', 'ita'];
const DEVICES = ['DESKTOP', 'MOBILE', 'TABLET'];

const verifyJwt = (assertion) => {
  const [h, c, sig] = String(assertion || '').split('.');
  if (!sig) return null;
  if (!crypto.createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, 'base64url'))) return null;
  return JSON.parse(Buffer.from(c, 'base64url').toString());
};
const googleError = (code, status, message, reason) => ({ status: code, json: { error: { code, message, status, ...(reason ? { errors: [{ message, domain: 'global', reason }] } : {}) } } });

// siteUrl, permissionLevel, per search type: [queries, pages, countries]
const SITES = [
  ['https://www.rosetta-demo.example/', 'siteOwner', { web: [130, 30, 8], image: [10, 5, 2] }],
  ['sc-domain:rosetta-demo.example', 'siteFullUser', { web: [40, 20, 5] }],
  ['https://old.rosetta-demo.example/', 'siteUnverifiedUser', { web: [5, 2, 1] }],
];

const createSearchConsoleApi = () => {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const tokens = new Set();
  let issued = 0;
  let lag; // days behind of the last final day
  let bump; // extra clicks on one day (recent data that changed): day -> n
  let calls;
  let sitemaps;

  const build = () => {
    lag = 3;
    bump = new Map();
    calls = 0;
    sitemaps = {
      [SITES[0][0]]: [
        { path: `${SITES[0][0]}sitemap_index.xml`, lastSubmitted: new Date(today - 200 * DAY).toISOString(), isPending: false, isSitemapsIndex: true, lastDownloaded: new Date(today - DAY).toISOString(), warnings: '0', errors: '0', contents: [{ type: 'web', submitted: '1240', indexed: '0' }, { type: 'image', submitted: '310', indexed: '0' }] },
        { path: `${SITES[0][0]}news-sitemap.xml`, lastSubmitted: new Date(today - 30 * DAY).toISOString(), isPending: false, isSitemapsIndex: false, type: 'sitemap', lastDownloaded: new Date(today - 2 * DAY).toISOString(), warnings: '2', errors: '1', contents: [{ type: 'web', submitted: '58', indexed: '0' }] },
      ],
      [SITES[1][0]]: [
        { path: 'https://shop.rosetta-demo.example/sitemap.xml', lastSubmitted: new Date(today - 90 * DAY).toISOString(), isPending: false, isSitemapsIndex: false, type: 'sitemap', lastDownloaded: new Date(today - 3 * DAY).toISOString(), warnings: '0', errors: '0', contents: [{ type: 'web', submitted: '412', indexed: '0' }] },
      ],
      [SITES[2][0]]: [],
    };
  };
  build();

  const token = (req) => {
    const b = req.body || {};
    if (req.method !== 'POST' || req.path !== '/token') return { status: 404, text: 'Not found' };
    if (b.grant_type === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
      const claims = verifyJwt(b.assertion);
      if (!claims) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } };
      if (claims.iss !== SERVICE_ACCOUNT.client_email || !String(claims.scope).split(' ').includes(SCOPE)) return { status: 400, json: { error: 'invalid_scope', error_description: 'Invalid OAuth scope or ID token audience provided.' } };
    } else if (b.grant_type === 'refresh_token') {
      if (b.client_id !== CLIENT.id || b.client_secret !== CLIENT.secret) return { status: 401, json: { error: 'invalid_client', error_description: 'Unauthorized' } };
      if (b.refresh_token !== CLIENT.refresh) return { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };
    } else return { status: 400, json: { error: 'unsupported_grant_type' } };
    issued += 1;
    const t = `recorded-gsc-access-${issued}`;
    tokens.add(t);
    return { json: { access_token: t, expires_in: 3599, token_type: 'Bearer', scope: SCOPE } };
  };

  // The metrics of one row: a deterministic number from its keys.
  const row = (keys, d, type, k) => {
    const impressions = 40 + ((k * 37 + Math.round(d / DAY)) % 300);
    const clicks = Math.floor(impressions / (6 + (k % 5))) + (bump.get(d) || 0);
    return { keys, clicks, impressions, ctr: clicks / impressions, ...(type === 'discover' || type === 'googleNews' ? {} : { position: Math.round((1 + (k % 40) * 0.7 + (Math.round(d / DAY) % 3) * 0.1) * 100) / 100 }) };
  };

  // Every row of one property, search type and day for a set of dimensions.
  const rowsOf = (site, type, d, dims) => {
    const counts = site[2][type];
    if (!counts) return [];
    const [nq, np, nc] = counts;
    const base = site[0].startsWith('sc-domain:') ? `https://shop.${site[0].slice(10)}/` : site[0];
    const query = (i) => `rosetta ${['studio', 'inlet', 'dbt', 'warehouse', 'duckdb'][i % 5]} ${i}`;
    const page = (i) => `${base}${i ? `p/${i}` : ''}`;
    const others = dims.filter((x) => x !== 'date');
    let combos;
    if (!others.length) combos = [[]];
    else if (others.join() === 'query') combos = Array.from({ length: nq }, (_, i) => [query(i)]);
    else if (others.join() === 'page') combos = Array.from({ length: np }, (_, i) => [page(i)]);
    else if (others.join() === 'page,query') combos = Array.from({ length: nq }, (_, i) => [page(i % np), query(i)]);
    else if (others.join() === 'country') combos = COUNTRIES.slice(0, nc).map((c) => [c]);
    else if (others.join() === 'device') combos = DEVICES.map((v) => [v]);
    else combos = [];
    return combos.map((keys, k) => row([iso(d), ...keys], d, type, k + (dims.length > 1 ? 1 : 0)));
  };

  const query = (req, site) => {
    const b = req.body || {};
    if (req.method !== 'POST') return googleError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    if (site[1] === 'siteUnverifiedUser') return googleError(403, 'PERMISSION_DENIED', `User does not have sufficient permission for site '${site[0]}'. See also: https://support.google.com/webmasters/answer/2451999.`, 'forbidden');
    const a = Date.parse(`${b.startDate}T00:00:00Z`);
    const z = Date.parse(`${b.endDate}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(z)) return googleError(400, 'INVALID_ARGUMENT', 'startDate and endDate are required (YYYY-MM-DD).');
    if (z < a) return googleError(400, 'INVALID_ARGUMENT', 'endDate must be on or after startDate.');
    const dims = b.dimensions || [];
    if (dims.some((x) => !DIMENSIONS.includes(x)) || new Set(dims).size !== dims.length) return googleError(400, 'INVALID_ARGUMENT', `Invalid dimensions: ${dims.join(',')}`);
    const type = b.type || 'web';
    if (!TYPES.includes(type)) return googleError(400, 'INVALID_ARGUMENT', `Invalid value at 'type' (${type})`);
    const state = b.dataState || 'final';
    if (!['final', 'all', 'hourly_all'].includes(state)) return googleError(400, 'INVALID_ARGUMENT', `Invalid value at 'data_state' (${state})`);
    const limit = b.rowLimit === undefined ? 1000 : Number(b.rowLimit);
    if (!(limit >= 1 && limit <= 25000)) return googleError(400, 'INVALID_ARGUMENT', 'rowLimit must be between 1 and 25000.');
    const startRow = Number(b.startRow || 0);
    if (startRow < 0) return googleError(400, 'INVALID_ARGUMENT', 'startRow must be non-negative.');
    const last = state === 'final' ? today - lag * DAY : today;
    const all = [];
    for (let d = Math.max(a, today - 486 * DAY); d <= Math.min(z, last); d += DAY) {
      const rows = rowsOf(site, type, d, dims);
      if (dims[0] !== 'date') rows.forEach((r) => r.keys.shift());
      rows.sort((x, y) => y.clicks - x.clicks || (x.keys.join() < y.keys.join() ? -1 : 1));
      all.push(...rows);
    }
    const out = { rows: all.slice(startRow, startRow + limit), responseAggregationType: dims.includes('page') ? 'byPage' : 'byProperty' };
    if (!out.rows.length) delete out.rows;
    if (state !== 'final' && dims[0] === 'date' && z >= today - (lag - 1) * DAY) out.metadata = { first_incomplete_date: iso(today - (lag - 1) * DAY) };
    return { json: out };
  };

  const handler = (req) => {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!bearer || !tokens.has(bearer[1])) return googleError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.');
    calls += 1;
    if (calls === 12) return googleError(429, 'RESOURCE_EXHAUSTED', "Quota exceeded for quota metric 'Queries' and limit 'Queries per minute per site' of service 'searchconsole.googleapis.com'.", 'rateLimitExceeded');
    if (req.path === '/webmasters/v3/sites') return { json: { siteEntry: SITES.map(([siteUrl, permissionLevel]) => ({ siteUrl, permissionLevel })) } };
    const m = /^\/webmasters\/v3\/sites\/([^/]+)\/(sitemaps|searchAnalytics\/query)$/.exec(req.path);
    if (!m) return googleError(404, 'NOT_FOUND', 'Not found');
    if (/[/:]/.test(m[1])) return googleError(404, 'NOT_FOUND', 'The site URL must be URL-encoded in the path.');
    const site = SITES.find((s) => s[0] === decodeURIComponent(m[1]));
    if (!site) return googleError(403, 'PERMISSION_DENIED', `User does not have sufficient permission for site '${decodeURIComponent(m[1])}'.`, 'forbidden');
    if (m[2] === 'sitemaps') return { json: sitemaps[site[0]].length ? { sitemap: sitemaps[site[0]] } : {} };
    return query(req, site);
  };

  return {
    client: CLIENT,
    serviceAccountKey: JSON.stringify(SERVICE_ACCOUNT),
    otherServiceAccountKey: () => {
      const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
      return JSON.stringify({ ...SERVICE_ACCOUNT, private_key: other.export({ type: 'pkcs8', format: 'pem' }) });
    },
    handler,
    tokenHandler: token,
    reset: build,
    today: iso(today),
    day: (n) => iso(today + n * DAY),
    sites: SITES.map((s) => s[0]),
    issued: () => issued,
    // One more day is final (two days behind now), the clicks of the oldest
    // day before it changed, and a new sitemap.
    advance: () => {
      bump.set(today - lag * DAY, 5);
      lag = 2;
      sitemaps[SITES[1][0]].push({ path: 'https://shop.rosetta-demo.example/products.xml', lastSubmitted: new Date().toISOString(), isPending: true, isSitemapsIndex: false, type: 'sitemap', warnings: '0', errors: '0', contents: [] });
    },
    rowOf: (siteIndex, type, n, dims) => rowsOf(SITES[siteIndex], type, today + n * DAY, dims),
  };
};

module.exports = { createSearchConsoleApi };
