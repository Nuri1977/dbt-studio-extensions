'use strict';
// Recorded Ghost Content API (<site>/ghost/api/content) for the tests, written
// by hand from Ghost's Content API reference (ghost.org/docs/content-api), in
// the shape it documents. NOT captured from a real site: every record here is
// sample data made up for the tests.
//
// The Content API key goes in the key query parameter; a wrong one is a 401
// { errors: [{ message, type }] }. Lists answer { <things>: [...], meta: {
// pagination: { page, limit, pages, total, next, prev } } } and take limit,
// page, order, include and an NQL filter. Only published posts and pages are
// served. One 429.

const ORIGIN = 'https://news.example.com';
const KEY = '22444f78447824223cefc48062';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('Z', '+00:00');

const createGhostApi = () => {
  let calls = 0;
  const tags = Array.from({ length: 15 }, (_, k) => ({ id: `t${k}`, name: `Tag ${k}`, slug: `tag-${k}`, description: null, visibility: k === 14 ? 'internal' : 'public', url: `${ORIGIN}/tag/tag-${k}/`, count: { posts: 17 } }));
  const authors = Array.from({ length: 4 }, (_, k) => ({ id: `a${k}`, name: `Author ${k}`, slug: `author-${k}`, bio: k ? null : 'Founder', location: 'Lisbon', website: null, url: `${ORIGIN}/author/author-${k}/`, count: { posts: 65 } }));
  const item = (kind, k, made, changed) => {
    const t = [tags[k % 15], tags[(k + 1) % 15]];
    const a = [authors[k % 4]];
    return { id: `${kind}${String(k).padStart(5, '0')}`, uuid: `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, title: `${kind === 'p' ? 'Story' : 'Page'} ${k}`, slug: `${kind}-${k}`, html: `<p>Text ${k}</p>`, comment_id: String(k), feature_image: k % 3 ? null : `${ORIGIN}/content/images/${k}.jpg`, featured: k % 25 === 0, visibility: k % 5 ? 'public' : 'members', created_at: iso(made), updated_at: iso(changed), published_at: iso(made), custom_excerpt: null, url: `${ORIGIN}/${kind}-${k}/`, excerpt: `Text ${k}`, reading_time: 1 + (k % 7), tags: t, authors: a, primary_tag: t[0], primary_author: a[0] };
  };
  const data = {
    posts: Array.from({ length: 260 }, (_, k) => item('p', k, T0 + k * 7200000, T0 + k * 7200000 + 60000)),
    pages: Array.from({ length: 6 }, (_, k) => item('g', k, T0 + k * 86400000, T0 + k * 86400000)),
    tags,
    authors,
    tiers: [{ id: 'free', name: 'Free', slug: 'free', description: null, active: true, type: 'free', visibility: 'public', welcome_page_url: null, created_at: iso(T0), updated_at: iso(T0), currency: null, benefits: [] }, ...['Supporter', 'Patron'].map((name, k) => ({ id: `tier${k}`, name, slug: name.toLowerCase(), description: `${name} tier`, active: true, type: 'paid', visibility: 'public', welcome_page_url: null, created_at: iso(T0), updated_at: iso(T0), monthly_price: 500 * (k + 1), yearly_price: 5000 * (k + 1), currency: 'EUR', benefits: ['Newsletter', 'Comments'] }))],
  };
  const handler = (req) => {
    if (req.query.get('key') !== KEY) return { status: 401, json: { errors: [{ message: 'Unknown Content API Key', type: 'UnauthorizedError' }] } };
    if (!req.headers['accept-version']) return { status: 400, json: { errors: [{ message: 'Accept-Version missing' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests', type: 'TooManyRequestsError' }] } };
    const p = req.path.replace(/^\/ghost\/api\/content\//, '').replace(/\/+$/, '');
    if (p === 'settings') return { json: { settings: { title: 'Example News', url: ORIGIN } } };
    if (!data[p]) return { status: 404, json: { errors: [{ message: 'Resource not found', type: 'NotFoundError' }] } };
    let rows = data[p].slice();
    const filter = req.query.get('filter') || '';
    const since = /updated_at:>='([^']+)'/.exec(filter);
    if (since) rows = rows.filter((r) => Date.parse(r.updated_at) >= Date.parse(`${since[1].replace(' ', 'T')}Z`));
    if (/visibility:\[public,internal\]/.test(filter)) rows = rows.filter((r) => ['public', 'internal'].includes(r.visibility));
    else if (p === 'tags') rows = rows.filter((r) => r.visibility === 'public');
    if (req.query.get('order') === 'updated_at asc') rows.sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at));
    const limit = Number(req.query.get('limit') ?? 15);
    const page = Number(req.query.get('page') ?? 1);
    const pages = Math.max(1, Math.ceil(rows.length / limit));
    return { json: { [p]: rows.slice((page - 1) * limit, page * limit), meta: { pagination: { page, limit, pages, total: rows.length, next: page < pages ? page + 1 : null, prev: page > 1 ? page - 1 : null } } } };
  };
  return {
    key: KEY,
    handler,
    // Two new posts and an old one edited.
    advance: () => {
      const now = Date.now();
      data.posts.push(item('p', 260, now - 120000, now - 120000), item('p', 261, now - 60000, now - 60000));
      data.posts[3] = { ...data.posts[3], title: 'Story 3, corrected', updated_at: iso(now - 30000) };
    },
  };
};

module.exports = { createGhostApi, ORIGIN };
