'use strict';
// Recorded Featurebase REST API (v2) for the tests, written by hand in the
// shape of Featurebase's API reference (docs.featurebase.app); NOT captured
// from a real organization. Every name in it is made up.
//
// X-API-Key header. Lists answer { results, page, limit, totalPages,
// totalResults } and take page and limit. Errors are { message }; one 429.

const ORIGIN = 'https://do.featurebase.app';
const KEY = 'featurebase_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createFeaturebaseApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const boards = [{ id: 'b-feat', category: 'Feature requests', private: false, roles: [], hidePostCreation: false }, { id: 'b-bug', category: 'Bugs', private: true, roles: ['team'], hidePostCreation: true }];
  const posts = [];
  const addPost = (k) => posts.push({ id: `p${1000 + k}`, title: `Post ${k}`, slug: `post-${k}`, content: '<p>Text</p>', postCategory: { category: boards[k % 2].category, id: boards[k % 2].id }, postStatus: { name: k % 5 ? 'In review' : 'Completed', type: k % 5 ? 'reviewing' : 'completed' }, upvotes: k % 11, commentCount: k % 3, author: `Lee ${k}`, authorEmail: `lee${k}@users.example`, tags: k % 4 ? [] : ['api'], eta: null, date: iso(T0 + k * HOUR), lastModified: iso(T0 + k * HOUR) });
  for (let k = 0; k < 230; k += 1) addPost(k);
  const changelogs = [0, 1, 2].map((k) => ({ id: `cl-${k}`, title: `Update ${k}`, slug: `update-${k}`, content: '<p>New</p>', categories: [{ name: 'New' }], state: 'live', date: iso(T0 + k * 24 * HOUR), createdAt: iso(T0), updatedAt: iso(T0) }));
  const page = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 10), 100);
    const p = Number(q.get('page') || 1);
    return { json: { results: rows.slice((p - 1) * limit, p * limit), page: p, limit, totalPages: Math.max(1, Math.ceil(rows.length / limit)), totalResults: rows.length } };
  };
  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/v2/posts') return page(posts, req.query);
    if (req.path === '/v2/changelog') return page(changelogs, req.query);
    if (req.path === '/v2/boards') return { json: { results: boards } };
    return { status: 404, json: { message: 'Not found' } };
  };
  return { key: KEY, handler, advance: () => addPost(230) };
};

module.exports = { createFeaturebaseApi, ORIGIN };
