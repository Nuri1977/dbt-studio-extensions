'use strict';
// Recorded Aha! REST API (v1) for the tests, written by hand in the shape of
// Aha!'s API reference (aha.io/api); NOT captured from a real account. Every
// name in it is made up.
//
// Bearer API key on https://<domain>.aha.io/api/v1. Lists answer
// { <name>: [...], pagination: { total_records, total_pages, current_page } }
// and take page and per_page; features and ideas also take updated_since.
// Errors are { error }; one 429.

const ORIGIN = 'https://acme.aha.io';
const KEY = 'aha_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createAhaApi = () => {
  let calls = 0;
  const T0 = Date.now() - 60 * 24 * HOUR;
  const releases = [{ id: '700', reference_num: 'APP-R-1', name: 'Spring', start_date: '2027-01-01', release_date: '2027-03-31', released: false, parking_lot: false, url: 'https://acme.aha.io/releases/APP-R-1', created_at: iso(T0) }];
  const products = [{ id: '10', reference_prefix: 'APP', name: 'App', product_line: false, workspace_type: 'product_workspace', created_at: iso(T0) }];
  const features = [];
  const addFeature = (k) => features.push({ id: String(9000 + k), reference_num: `APP-${k + 1}`, name: `Feature ${k}`, url: `https://acme.aha.io/features/APP-${k + 1}`, workflow_status: { name: k % 4 ? 'In development' : 'Shipped', complete: k % 4 === 0 }, assigned_to_user: { email: 'pm@acme.example' }, release: { id: '700', name: 'Spring' }, start_date: '2027-01-05', due_date: null, progress: k % 100, score: 12, tags: k % 3 ? [] : ['mobile'], created_at: iso(T0 + k * 2 * HOUR), updated_at: iso(T0 + k * 2 * HOUR) });
  for (let k = 0; k < 210; k += 1) addFeature(k);
  const ideas = [0, 1, 2, 3].map((k) => ({ id: String(500 + k), reference_num: `APP-I-${k + 1}`, name: `Idea ${k}`, url: `https://acme.aha.io/ideas/APP-I-${k + 1}`, workflow_status: { name: 'Needs review' }, votes: k * 3, endorsements_count: k, comments_count: 0, visibility: 'public', product_id: '10', categories: [{ name: 'UX' }], created_at: iso(T0 + k * 24 * HOUR), updated_at: iso(T0 + k * 24 * HOUR) }));
  const page = (name, rows, q) => {
    const since = q.get('updated_since');
    const list = since ? rows.filter((r) => r.updated_at >= since) : rows;
    const size = Math.min(Number(q.get('per_page') || 30), 200);
    const p = Number(q.get('page') || 1);
    return { json: { [name]: list.slice((p - 1) * size, p * size), pagination: { total_records: list.length, total_pages: Math.max(1, Math.ceil(list.length / size)), current_page: p } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { error: 'Authentication failed' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    if (req.path === '/api/v1/me') return { json: { user: { id: '1', name: 'Pat Manager', email: 'pm@acme.example' } } };
    if (req.path === '/api/v1/features') return page('features', features, req.query);
    if (req.path === '/api/v1/ideas') return page('ideas', ideas, req.query);
    if (req.path === '/api/v1/releases') return page('releases', releases, req.query);
    if (req.path === '/api/v1/products') return page('products', products, req.query);
    return { status: 404, json: { error: 'Not found' } };
  };
  return { key: KEY, handler, advance: () => addFeature(210) };
};

module.exports = { createAhaApi, ORIGIN };
