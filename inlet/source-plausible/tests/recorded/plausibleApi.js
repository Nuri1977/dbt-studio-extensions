'use strict';
// Recorded Plausible API for the tests, written by hand from Plausible's own
// docs (plausible.io/docs/stats-api-v2 and plausible.io/docs/sites-api), in
// the shape they document. NOT captured from a real site: every number here
// is sample data made up for the tests.
//
// https://plausible.io, signed in with Authorization: Bearer <Stats API key>;
// a wrong key answers 401 { error }. Stats API v2: POST /api/v2/query with
// { site_id, metrics, date_range: [from day, to day] or "30d", dimensions,
// order_by, pagination: { limit (at most 10,000), offset } }; the answer is
// { results: [{ metrics: [...], dimensions: [...] }], meta, query }, rows in
// the order asked for. Session metrics (bounce_rate, views_per_visit,
// visit_duration) cannot be asked for with event dimensions (400), and a
// site the key cannot see answers 400. Sites API (read-only, a Stats API key
// works): GET /api/v1/sites/:site_id, GET /api/v1/sites/goals?site_id (paged
// by after and limit, meta { after, before, limit }), GET
// /api/v1/sites/custom-props?site_id. One 429 on the way.

const ORIGIN = 'https://plausible.io';
const API_KEY = 'plausible-recorded-sample-key-not-a-real-one';
const SITE = 'shop.example.com';
const DAY = 24 * 60 * 60 * 1000;
const HISTORY = 120; // days of stats, ending today (UTC)

const SOURCES = ['Direct / None', 'Google', 'Bing', 'DuckDuckGo', 'Twitter', 'Hacker News', 'GitHub', 'Newsletter'];
const REFERRERS = [['Direct / None', 'Direct / None'], ['Google', 'google.com'], ['Google', 'google.de'], ['Bing', 'bing.com'], ['DuckDuckGo', 'duckduckgo.com'], ['Twitter', 't.co'], ['Twitter', 'x.com'], ['Hacker News', 'news.ycombinator.com'], ['GitHub', 'github.com'], ['GitHub', 'gist.github.com'], ['Newsletter', 'Newsletter'], ['Google', 'google.co.uk'], ['Bing', 'cn.bing.com'], ['Twitter', 'mobile.twitter.com'], ['Hacker News', 'hn.algolia.com']];
const UTMS = [['newsletter', 'email', 'december'], ['newsletter', 'email', 'november'], ['google', 'cpc', 'brand'], ['google', 'cpc', 'generic'], ['twitter', 'social', 'launch'], ['partner', 'referral', 'spring']];
const COUNTRIES = [['US', 'United States'], ['DE', 'Germany'], ['GB', 'United Kingdom'], ['FR', 'France'], ['MK', 'North Macedonia'], ['NL', 'Netherlands'], ['SE', 'Sweden'], ['IN', 'India'], ['BR', 'Brazil'], ['CA', 'Canada'], ['AU', 'Australia'], ['JP', 'Japan'], ['ES', 'Spain'], ['IT', 'Italy'], ['PL', 'Poland'], ['AT', 'Austria'], ['CH', 'Switzerland'], ['BE', 'Belgium'], ['DK', 'Denmark'], ['NO', 'Norway'], ['FI', 'Finland'], ['IE', 'Ireland'], ['PT', 'Portugal'], ['CZ', 'Czechia'], ['RS', 'Serbia']];
const PAGES = ['/', ...Array.from({ length: 399 }, (_, k) => `/blog/post-${k + 1}`)];
const GOALS = ['Signup', 'Visit /register', 'Purchase', 'Newsletter'];
const EVENT_DIMS = ['event:page', 'event:goal'];
const SESSION_METRICS = ['bounce_rate', 'views_per_visit', 'visit_duration'];
const METRICS = ['visitors', 'visits', 'pageviews', 'views_per_visit', 'bounce_rate', 'visit_duration', 'events', 'conversion_rate'];

// Dimension values, and on which days (day number since 1970) a value has data.
const CATALOG = {
  'event:page': { values: PAGES.map((p) => [p]), on: (v, d) => (d * 7 + v) % 10 !== 0 },
  'visit:entry_page': { values: PAGES.slice(0, 20).map((p) => [p]), on: (v, d) => (d + v) % 5 !== 0 },
  'visit:exit_page': { values: PAGES.slice(0, 20).map((p) => [p]), on: (v, d) => (d + v) % 4 !== 0 },
  'visit:source': { values: SOURCES.map((s) => [s]), on: () => true },
  'visit:source,visit:referrer': { values: REFERRERS, on: (v, d) => (d + v) % 3 !== 0 },
  'visit:utm_source,visit:utm_medium,visit:utm_campaign': { values: UTMS, on: (v, d) => (d + v) % 2 === 0 },
  'visit:country,visit:country_name': { values: COUNTRIES, on: (v, d) => (d * 3 + v) % 6 !== 0 },
  'visit:device': { values: [['Desktop'], ['Mobile'], ['Tablet']], on: () => true },
  'visit:browser': { values: [['Chrome'], ['Safari'], ['Firefox'], ['Edge'], ['Samsung Internet'], ['Opera']], on: (v, d) => v < 4 || (d + v) % 2 === 0 },
  'visit:os': { values: [['Windows'], ['Mac'], ['iOS'], ['Android'], ['GNU/Linux']], on: () => true },
  'event:goal': { values: GOALS.map((g) => [g]), on: (v, d) => (d + v) % 3 !== 0 },
  '': { values: [[]], on: () => true },
};

const hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
};
const dayText = (d) => new Date(d * DAY).toISOString().slice(0, 10);
const dayOf = (text) => Math.floor(Date.parse(`${text}T00:00:00Z`) / DAY);

const createPlausibleApi = () => {
  const TODAY = Math.floor(Date.now() / DAY);
  const FIRST = TODAY - HISTORY + 1;
  let bump = 0; // added to today's visitors after advance()
  const extra = []; // [values, day] rows added by advance()
  let throttled = false;

  const metricsOf = (key, values, d, metrics) => {
    const h = hash(`${key}|${values.join('|')}|${d}`);
    const visitors = 5 + (h % 200) + (d === TODAY ? bump : 0);
    const visits = visitors + (h % 7);
    const pageviews = visits * 2 + (h % 5);
    const all = { visitors, visits, pageviews, views_per_visit: Math.round((pageviews / visits) * 100) / 100, bounce_rate: 10 + (h % 80), visit_duration: 20 + (h % 400), events: pageviews + (h % 3), conversion_rate: Math.round((h % 1000) / 10) / 10 };
    return metrics.map((m) => all[m]);
  };

  // The rows of a stats query, before ordering and paging.
  const rowsOf = (dims, from, to, metrics) => {
    const timeAt = dims.indexOf('time:day');
    const other = dims.filter((x) => x !== 'time:day');
    const key = other.join(',');
    const cat = CATALOG[key];
    if (!cat) return null;
    const out = [];
    for (let d = Math.max(from, FIRST); d <= Math.min(to, TODAY); d += 1) {
      const vals = cat.values.map((v, i) => [v, i]).filter(([, i]) => cat.on(i, d));
      for (const [e, day] of extra) if (key === 'event:page' && day === d) vals.push([e, -1]);
      for (const [v] of vals) {
        const dimsOut = other.length ? [...v] : [];
        if (timeAt >= 0) dimsOut.splice(timeAt, 0, dayText(d));
        out.push({ metrics: metricsOf(key, v, d, metrics), dimensions: dimsOut });
      }
      if (timeAt < 0 && !other.length) break;
    }
    return out;
  };

  const bad = (error) => ({ status: 400, json: { error } });

  const query = (req) => {
    const q = req.body || {};
    if (q.site_id !== SITE) return bad(`Site does not exist or user does not have access to it.`);
    const metrics = q.metrics || [];
    const dims = q.dimensions || [];
    if (!metrics.length || metrics.some((m) => !METRICS.includes(m))) return bad(`Invalid metrics ${JSON.stringify(metrics)}`);
    if (dims.some((x) => EVENT_DIMS.includes(x)) && metrics.some((m) => SESSION_METRICS.includes(m))) return bad(`Session metric(s) \`${metrics.filter((m) => SESSION_METRICS.includes(m)).join(', ')}\` cannot be queried along with event dimensions.`);
    if (metrics.includes('conversion_rate') && !dims.includes('event:goal')) return bad('Metric `conversion_rate` can only be queried with event:goal filters or dimensions.');
    let from;
    let to;
    if (q.date_range === '30d') {
      from = TODAY - 30;
      to = TODAY - 1;
    } else if (Array.isArray(q.date_range) && q.date_range.length === 2 && q.date_range.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))) {
      [from, to] = q.date_range.map(dayOf);
      if (from > to) return bad('Invalid date_range: the first day is after the last');
    } else return bad(`Invalid date_range ${JSON.stringify(q.date_range)}`);
    const pagination = q.pagination || {};
    const limit = pagination.limit ?? 10000;
    const offset = pagination.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000 || !Number.isInteger(offset) || offset < 0) return bad('Invalid pagination: limit must be between 1 and 10000');
    for (const [field] of q.order_by || []) if (!metrics.includes(field) && !dims.includes(field)) return bad(`Invalid order_by entry ${field}: it must be in metrics or dimensions`);
    // One rate limit answer, the first time devices are asked for.
    if (dims.includes('visit:device') && !throttled) {
      throttled = true;
      return { status: 429, json: { error: 'Too many API requests in the last hour. Please try again later.' }, headers: { 'retry-after': '1' } };
    }
    let rows = rowsOf(dims, from, to, metrics);
    if (!rows) return bad(`Invalid dimensions ${JSON.stringify(dims)}`);
    if (!dims.length) {
      // Totals over the whole range.
      let sum = 0;
      for (let d = Math.max(from, FIRST); d <= Math.min(to, TODAY); d += 1) sum += metricsOf('', [], d, ['visitors'])[0];
      rows = [{ metrics: metrics.map(() => sum), dimensions: [] }];
    }
    const order = q.order_by || [];
    rows.sort((a, b) => {
      for (const [field, dir] of order) {
        const i = dims.indexOf(field);
        const x = i >= 0 ? a.dimensions[i] : a.metrics[metrics.indexOf(field)];
        const y = i >= 0 ? b.dimensions[i] : b.metrics[metrics.indexOf(field)];
        const c = x < y ? -1 : x > y ? 1 : 0;
        if (c) return dir === 'desc' ? -c : c;
      }
      return 0;
    });
    return { json: { results: rows.slice(offset, offset + limit), meta: {}, query: { site_id: SITE, metrics, date_range: [`${dayText(from)}T00:00:00+01:00`, `${dayText(to)}T23:59:59+01:00`], filters: [], dimensions: dims, order_by: order, include: {}, pagination: { limit, offset } } } };
  };

  const GOAL_LIST = [
    { id: '1', goal_type: 'event', display_name: 'Signup', event_name: 'Signup', page_path: null, custom_props: {} },
    { id: '2', goal_type: 'page', display_name: 'Visit /register', event_name: null, page_path: '/register', custom_props: {} },
    { id: '3', goal_type: 'event', display_name: 'Purchase', event_name: 'Purchase', page_path: null, custom_props: { plan: 'pro' } },
    { id: '4', goal_type: 'event', display_name: 'Newsletter', event_name: 'Newsletter', page_path: null, custom_props: {} },
    ...Array.from({ length: 126 }, (_, k) => ({ id: String(5 + k), goal_type: 'page', display_name: `Visit /docs/page-${k}`, event_name: null, page_path: `/docs/page-${k}`, custom_props: {} })),
  ];

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${API_KEY}`) return { status: 401, json: { error: 'Invalid API key or site ID. Please make sure you\'re using a valid API key with access to the site you\'ve requested.' } };
    if (req.method === 'POST' && req.path === '/api/v2/query') return query(req);
    if (req.method !== 'GET') return { status: 404, json: { error: 'Not found' } };
    if (req.path === '/api/v1/sites/goals') {
      if (req.query.get('site_id') !== SITE) return { status: 404, json: { error: 'Site could not be found' } };
      const limit = Number(req.query.get('limit') || 100);
      if (limit > 1000) return bad('Limit must be at most 1000');
      const after = req.query.get('after');
      const start = after ? GOAL_LIST.findIndex((g) => g.id === Buffer.from(after, 'base64url').toString()) + 1 : 0;
      const page = GOAL_LIST.slice(start, start + limit);
      const more = start + limit < GOAL_LIST.length;
      return { json: { goals: page, meta: { after: more ? Buffer.from(page[page.length - 1].id).toString('base64url') : null, before: start ? 'b' : null, limit } } };
    }
    if (req.path === '/api/v1/sites/custom-props') {
      if (req.query.get('site_id') !== SITE) return { status: 404, json: { error: 'Site could not be found' } };
      return { json: { custom_properties: [{ property: 'logged_in' }, { property: 'author' }, { property: 'plan' }] } };
    }
    if (req.path === `/api/v1/sites/${SITE}`) return { json: { domain: SITE, timezone: 'Europe/Skopje', custom_properties: ['logged_in', 'author', 'plan'], tracker_script_configuration: { id: 'pa-sample0000000000000', installation_type: 'manual', track_404_pages: true, hash_based_routing: false, outbound_links: true, file_downloads: false, revenue_tracking: false, tagged_events: false, form_submissions: false, pageview_props: true } } };
    if (req.path.startsWith('/api/v1/sites/')) return { status: 404, json: { error: 'Site could not be found' } };
    return { status: 404, json: { error: 'Not found' } };
  };

  // How many rows a stream's dimensions give for the days from..to (day numbers).
  const count = (dims, from, to) => rowsOf(['time:day', ...dims], from, to, ['visitors']).length;

  return {
    apiKey: API_KEY,
    site: SITE,
    origin: ORIGIN,
    today: TODAY,
    dayText,
    handler,
    count,
    goalCount: GOAL_LIST.length,
    visitorsOn: (key, values, d) => metricsOf(key, values, d, ['visitors'])[0],
    // Today's numbers grow (every row of today gets 25 more visitors) and a
    // new page has its first visits today.
    advance: () => {
      bump = 25;
      extra.push([['/launch'], TODAY]);
    },
  };
};

module.exports = { createPlausibleApi, ORIGIN, API_KEY, SITE };
