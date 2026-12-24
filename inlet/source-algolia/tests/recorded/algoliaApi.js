'use strict';
// Recorded Algolia Search and Analytics APIs for the tests, written by hand in
// the shape of Algolia's API reference (algolia.com/doc/rest-api); NOT
// captured from a real application. Every name in it is made up.
//
// https://<APP>.algolia.net/1/... and https://analytics.us.algolia.com/2/...
// with "X-Algolia-Application-Id" and "X-Algolia-API-Key". /1/indexes answers
// { items, nbPages }; /1/logs takes offset and length (at most 1000) and
// answers { logs }, newest first; /1/indexes/<i>/browse pages with cursor;
// /2/searches/count answers { count, dates: [{ date, count }] }. Errors are
// { message, status }; one 429 on the way.

const APP = 'ACME123XYZ';
const SEARCH = `https://${APP.toLowerCase()}.algolia.net`;
const ANALYTICS = 'https://analytics.us.algolia.com';
const KEY = 'algolia-recorded-admin-key-000000';
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

const createAlgoliaApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const indices = [
    { name: 'products', entries: 2500, dataSize: 1e6, fileSize: 2e6, lastBuildTimeS: 3, numberOfPendingTasks: 0, pendingTask: false, replicas: ['products_price_asc'], createdAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - DAY) },
    { name: 'products_price_asc', entries: 2500, dataSize: 1e6, fileSize: 2e6, lastBuildTimeS: 2, numberOfPendingTasks: 0, pendingTask: false, primary: 'products', createdAt: iso(NOW - 300 * DAY), updatedAt: iso(NOW - DAY) },
    { name: 'articles', entries: 40, dataSize: 1e4, fileSize: 2e4, lastBuildTimeS: 0, numberOfPendingTasks: 0, pendingTask: false, createdAt: iso(NOW - 100 * DAY), updatedAt: iso(NOW - 3 * DAY) },
  ];
  const hits = Array.from({ length: 2500 }, (_, k) => ({ objectID: `p${k}`, name: `Product ${k}`, price: k % 100, tags: ['a'] }));
  let todayCount = 50;
  const log = (k, t) => ({ timestamp: iso(t), method: 'POST', answer_code: '200', query_body: '{"params":"query=x"}', answer: '{}', url: '/1/indexes/products/query', ip: '203.0.113.5', query_headers: 'X-Algolia-API-Key: xx***', sha1: `sha${String(k).padStart(5, '0')}`, nb_api_calls: '1', processing_time_ms: '2', index: 'products', query_nb_hits: '12' });
  // 1,500 logs, one an hour, newest first (the newest an hour ago).
  const logs = Array.from({ length: 1500 }, (_, k) => log(k, NOW - (1500 - k) * 3600000)).reverse();

  const search = (req) => {
    if (req.path === '/1/indexes') return { json: { items: indices, nbPages: 1 } };
    if (req.path === '/1/logs') {
      const length = Number(req.query.get('length') || 10);
      if (length > 1000) return { status: 400, json: { message: 'length must be at most 1000', status: 400 } };
      const offset = Number(req.query.get('offset') || 0);
      return { json: { logs: logs.slice(offset, offset + length) } };
    }
    if (req.path === '/1/indexes/products/browse') {
      const per = Number(req.query.get('hitsPerPage') || 1000);
      const from = Number(req.query.get('cursor') || 0);
      const next = from + per < hits.length ? String(from + per) : undefined;
      return { json: { hits: hits.slice(from, from + per), cursor: next, nbHits: hits.length } };
    }
    return { status: 404, json: { message: 'Index does not exist', status: 404 } };
  };

  const analytics = (req) => {
    const index = req.query.get('index');
    if (!indices.some((i) => i.name === index && !i.primary)) return { status: 404, json: { message: 'Index not found', status: 404 } };
    const start = Date.parse(req.query.get('startDate'));
    const end = Date.parse(req.query.get('endDate'));
    if (req.path === '/2/searches/count') {
      const dates = [];
      for (let t = Math.max(start, NOW - 89 * DAY); t <= end; t += DAY) dates.push({ date: day(t), count: t === NOW ? todayCount : (index === 'products' ? 300 : 10) });
      return { json: { count: dates.reduce((s, d) => s + d.count, 0), dates } };
    }
    if (req.path === '/2/searches') return { json: { searches: Array.from({ length: index === 'products' ? 20 : 5 }, (_, k) => ({ search: `term ${k}`, count: 100 - k, nbHits: 10 })) } };
    return { status: 404, json: { message: 'Not found', status: 404 } };
  };

  const guard = (fn) => (req) => {
    calls += 1;
    if (req.headers['x-algolia-api-key'] !== KEY || req.headers['x-algolia-application-id'] !== APP) return { status: 403, json: { message: 'Invalid Application-ID or API key', status: 403 } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests', status: 429 } };
    return fn(req);
  };

  return {
    app: APP,
    key: KEY,
    origins: { [SEARCH]: guard(search), [ANALYTICS]: guard(analytics) },
    // More searches today, and a new log line.
    advance: () => { todayCount = 80; logs.unshift(log(1500, NOW + 1800000)); },
  };
};

module.exports = { createAlgoliaApi };
