'use strict';
// Recorded Frill REST API (v1) for the tests, written by hand in the shape of
// Frill's API reference (api.frill.co/docs); NOT captured from a real
// workspace. Every name in it is made up.
//
// Bearer key. Lists answer { data, pagination: { total, limit, before, after } }
// and take limit and after (a cursor, null on the last page). Records are keyed
// by idx. Errors are { message }; one 429.

const ORIGIN = 'https://api.frill.co';
const KEY = 'frill_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createFrillApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const statuses = ['Under review', 'Planned', 'Done'].map((name, k) => ({ idx: `st_${k}`, name, color: '#ccc', is_completed: k === 2, position: k }));
  const topics = [{ idx: 'tp_1', name: 'Mobile', slug: 'mobile', is_private: false, created_at: iso(T0) }];
  const followers = Array.from({ length: 40 }, (_, k) => ({ idx: `fl_${k}`, name: `Robin ${k}`, email: `r${k}@users.example`, vote_count: k, idea_count: k % 3, comment_count: 1, created_at: iso(T0 + k * HOUR) }));
  const ideas = [];
  const addIdea = (k) => ideas.push({ idx: `id_${k}`, name: `Idea ${k}`, slug: `idea-${k}`, description: '<p>Please</p>', vote_count: k % 17, comment_count: k % 4, is_private: false, is_completed: k % 10 === 0, is_archived: false, status: statuses[k % 3], topics: k % 2 ? [{ idx: 'tp_1', name: 'Mobile' }] : [], author: { idx: `fl_${k % 40}` }, approval_status: 'approved', created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) });
  for (let k = 0; k < 150; k += 1) addIdea(k);
  const announcements = [0, 1].map((k) => ({ idx: `an_${k}`, name: `Release ${k}`, slug: `release-${k}`, excerpt: 'New things', is_published: k === 0, published_at: k === 0 ? iso(T0) : null, reaction_count: 5, categories: [{ idx: 'cat_1', name: 'New' }], created_at: iso(T0), updated_at: iso(T0) }));
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { message: 'Unauthenticated.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Attempts.' } };
    const rows = { '/v1/ideas': ideas, '/v1/announcements': announcements, '/v1/topics': topics, '/v1/statuses': statuses, '/v1/followers': followers }[req.path];
    if (!rows) return { status: 404, json: { message: 'Not found' } };
    const limit = Math.min(Number(req.query.get('limit') || 20), 100);
    const at = Number(req.query.get('after') || 0);
    const next = at + limit < rows.length ? String(at + limit) : null;
    return { json: { data: rows.slice(at, at + limit), pagination: { total: rows.length, limit, before: at ? String(at) : null, after: next } } };
  };
  return { key: KEY, handler, advance: () => addIdea(150) };
};

module.exports = { createFrillApi, ORIGIN };
