'use strict';
// Recorded Sanity HTTP API for the tests, written by hand in the shape of
// Sanity's HTTP API reference (sanity.io/docs/http-api); NOT captured from a
// real project. Every name in it is made up.
//
// https://<project>.api.sanity.io/v2021-10-21/data/query/<dataset>?query=<GROQ>
// with "Authorization: Bearer <token>"; GROQ parameters come as $name=<JSON>.
// Answers { query, result, ms }. This fake understands only the queries the
// connector sends: count(*), and filtered lists ordered by _id and sliced
// [0...n]. https://api.sanity.io/v2021-06-07/projects/<id>/datasets lists the
// datasets. Errors are { error: { description } }; one 429 on the way.

const PROJECT = 'abc123de';
const DATA = `https://${PROJECT}.api.sanity.io`;
const MANAGE = 'https://api.sanity.io';
const TOKEN = 'sk-recorded-viewer-token-000000000000';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();

const createSanityApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const doc = (k, t, draft = false) => ({ _id: `${draft ? 'drafts.' : ''}post-${String(k).padStart(4, '0')}`, _type: k % 4 ? 'post' : 'author', _rev: `r${k}`, _createdAt: iso(NOW - 400 * DAY), _updatedAt: iso(t), title: `Post ${k}`, slug: { current: `post-${k}` } });
  // 2,400 documents, each changed once over the last 120 days; ten drafts.
  const docs = Array.from({ length: 2400 }, (_, k) => doc(k, NOW - (119 - Math.floor(k / 20)) * DAY));
  for (let k = 0; k < 10; k += 1) docs.push(doc(k, NOW - 2 * DAY, true));
  const assets = Array.from({ length: 30 }, (_, k) => ({ _id: `image-${k}`, _type: k % 5 ? 'sanity.imageAsset' : 'sanity.fileAsset', _rev: 'a', _createdAt: iso(NOW - 50 * DAY), _updatedAt: iso(NOW - 50 * DAY), url: `https://cdn.sanity.io/images/${PROJECT}/production/${k}.jpg`, originalFilename: `photo-${k}.jpg`, mimeType: 'image/jpeg', extension: 'jpg', size: 12345, metadata: { dimensions: { width: 800, height: 600 } } }));

  const query = (req) => {
    if (req.path !== '/v2021-10-21/data/query/production') return { status: 404, json: { error: { description: 'Dataset not found' } } };
    const q = req.query.get('query');
    if (q === 'count(*)') return { json: { query: q, result: docs.length + assets.length, ms: 3 } };
    const slice = /\[0\.\.\.(\d+)\]$/.exec(q);
    if (!slice || !q.includes('order(_id)')) return { status: 400, json: { error: { description: 'This fake does not understand the query' } } };
    const p = (name) => (req.query.has(`$${name}`) ? JSON.parse(req.query.get(`$${name}`)) : undefined);
    const since = p('since');
    const after = p('after');
    if (after === undefined) return { status: 400, json: { error: { description: 'param $after referenced, but not provided' } } };
    let rows = q.includes('sanity.imageAsset') ? assets : docs;
    rows = rows.filter((d) => d._id > after && (since === undefined || d._updatedAt >= since));
    rows = rows.slice().sort((a, b) => (a._id < b._id ? -1 : 1)).slice(0, Number(slice[1]));
    return { json: { query: q, result: rows, ms: 5 } };
  };

  const manage = (req) => {
    if (req.path !== `/v2021-06-07/projects/${PROJECT}/datasets`) return { status: 404, json: { error: { description: 'Project not found' } } };
    return { json: [{ name: 'production', aclMode: 'private', createdAt: iso(NOW - 500 * DAY), createdByUserId: 'u1', addonFor: null, datasetProfile: 'content', features: [], tags: [] }, { name: 'staging', aclMode: 'private', createdAt: iso(NOW - 200 * DAY), createdByUserId: 'u1', addonFor: null, datasetProfile: 'content', features: [], tags: [{ name: 'test' }] }] };
  };

  const guard = (fn) => (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: { description: 'Session not found' } } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { description: 'API rate limit exceeded' } } };
    return fn(req);
  };

  return {
    project: PROJECT,
    token: TOKEN,
    origins: { [DATA]: guard(query), [MANAGE]: guard(manage) },
    // A post edited today.
    advance: () => { const d = docs.find((x) => x._id === 'post-0005'); d._updatedAt = iso(NOW + 3600000); d._rev = 'r5b'; },
  };
};

module.exports = { createSanityApi };
