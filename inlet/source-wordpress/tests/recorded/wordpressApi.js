'use strict';
// Recorded WordPress REST API (<site>/wp-json/wp/v2) for the tests, written
// by hand from the WordPress REST API handbook (developer.wordpress.org/rest-api),
// in the shape it documents. NOT captured from a real site: every record here
// is sample data made up for the tests.
//
// Basic sign-in with a user name and an application password; a wrong one is
// a 401 { code, message, data: { status } }. Lists are JSON arrays that take
// per_page (at most 100) and page, and send X-WP-Total, X-WP-TotalPages and a
// Link header with rel="next" while there are more pages. Times come twice,
// in the site's time zone (date, modified) and in GMT with no zone (date_gmt,
// modified_gmt). One 429.

const ORIGIN = 'https://blog.example.com';
const USER = 'editor';
const PASSWORD = 'abcd EFGH ijkl MNOP qrst UVWX';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const gmt = (t) => new Date(t).toISOString().slice(0, 19);
const local = (t) => new Date(t + 3600000).toISOString().slice(0, 19);

const createWordPressApi = () => {
  let calls = 0;
  const post = (k, made, changed, type = 'post') => ({ id: (type === 'post' ? 1000 : 5000) + k, date: local(made), date_gmt: gmt(made), guid: { rendered: `${ORIGIN}/?p=${k}` }, modified: local(changed), modified_gmt: gmt(changed), slug: `${type}-${k}`, status: k % 10 === 0 ? 'draft' : 'publish', type, link: `${ORIGIN}/${type}-${k}/`, title: { rendered: `${type === 'post' ? 'Post' : 'Page'} ${k}` }, content: { rendered: `<p>Body of ${k}</p>`, protected: false }, excerpt: { rendered: `<p>About ${k}</p>`, protected: false }, author: 1 + (k % 3), featured_media: k % 4 ? 0 : 9000 + k, comment_status: 'open', ping_status: 'open', sticky: k === 7, template: '', format: 'standard', meta: [], categories: [1 + (k % 8)], tags: [100 + (k % 25), 100 + ((k + 3) % 25)], parent: 0, menu_order: type === 'page' ? k : undefined });
  const data = {
    posts: Array.from({ length: 230 }, (_, k) => post(k, T0 + k * 3600000, T0 + k * 3600000 + 600000)),
    pages: Array.from({ length: 12 }, (_, k) => post(k, T0 + k * 86400000, T0 + k * 86400000, 'page')),
    comments: Array.from({ length: 120 }, (_, k) => ({ id: 20000 + k, post: 1000 + (k % 50), parent: k % 5 ? 0 : 20000 + k - 1, author: k % 3 ? 0 : 2, author_name: `Reader ${k}`, author_url: '', date: local(T0 + k * 600000), date_gmt: gmt(T0 + k * 600000), content: { rendered: `<p>Comment ${k}</p>` }, link: `${ORIGIN}/post-${k % 50}/#comment-${20000 + k}`, status: 'approved', type: 'comment' })),
    categories: Array.from({ length: 8 }, (_, k) => ({ id: 1 + k, count: k === 0 ? 29 : 29 + (k < 6 ? 0 : -1), description: '', link: `${ORIGIN}/category/c${k}/`, name: k ? `Category ${k}` : 'Uncategorized', slug: `c${k}`, taxonomy: 'category', parent: k > 4 ? 2 : 0, meta: [] })),
    tags: Array.from({ length: 25 }, (_, k) => ({ id: 100 + k, count: 18, description: '', link: `${ORIGIN}/tag/t${k}/`, name: `Tag ${k}`, slug: `t${k}`, taxonomy: 'post_tag', meta: [] })),
    users: Array.from({ length: 3 }, (_, k) => ({ id: 1 + k, name: ['Admin', 'Editor', 'Writer'][k], url: '', description: '', link: `${ORIGIN}/author/u${k}/`, slug: `u${k}`, avatar_urls: {} })),
    media: Array.from({ length: 40 }, (_, k) => ({ id: 9000 + k * 4, date: local(T0 + k * 86400000), date_gmt: gmt(T0 + k * 86400000), modified: local(T0 + k * 86400000), modified_gmt: gmt(T0 + k * 86400000), slug: `image-${k}`, type: 'attachment', title: { rendered: `Image ${k}` }, author: 1, alt_text: k % 2 ? `Alt ${k}` : '', media_type: 'image', mime_type: 'image/jpeg', post: 1000 + k * 4, source_url: `${ORIGIN}/wp-content/uploads/2025/01/image-${k}.jpg` })),
  };
  const auth = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`;
  const handler = (req) => {
    if (req.headers.authorization !== auth) return { status: 401, json: { code: 'incorrect_password', message: 'The provided password is an invalid application password.', data: { status: 401 } } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 'too_many_requests', message: 'Too many requests', data: { status: 429 } } };
    const p = req.path.replace(/^\/wp-json\/wp\/v2\//, '').replace(/\/+$/, '');
    if (p === 'users/me') return { json: { id: 2, name: 'Editor', slug: 'u1' } };
    if (!data[p]) return { status: 404, json: { code: 'rest_no_route', message: 'No route was found matching the URL and request method.', data: { status: 404 } } };
    const per = Number(req.query.get('per_page') ?? 10);
    if (!(per >= 1 && per <= 100)) return { status: 400, json: { code: 'rest_invalid_param', message: 'Invalid parameter(s): per_page', data: { status: 400 } } };
    let rows = data[p].slice();
    const after = req.query.get('modified_after');
    if (after) rows = rows.filter((r) => Date.parse(`${r.modified_gmt}Z`) > Date.parse(after));
    if (req.query.get('orderby') === 'modified') rows.sort((a, b) => a.modified_gmt.localeCompare(b.modified_gmt));
    if (p !== 'posts' && p !== 'pages') rows = rows.filter((r) => r.status !== 'draft');
    else if (req.query.get('status') !== 'any') rows = rows.filter((r) => r.status === 'publish');
    const pages = Math.max(1, Math.ceil(rows.length / per));
    const page = Number(req.query.get('page') ?? 1);
    if (page > pages) return { status: 400, json: { code: 'rest_post_invalid_page_number', message: 'The page number requested is larger than the number of pages available.', data: { status: 400 } } };
    const headers = { 'x-wp-total': String(rows.length), 'x-wp-totalpages': String(pages) };
    if (page < pages) {
      const next = new URLSearchParams(req.query);
      next.set('page', String(page + 1));
      headers.link = `<${ORIGIN}${req.path}?${next}>; rel="next"`;
    }
    return { headers, json: rows.slice((page - 1) * per, page * per) };
  };
  return {
    user: USER,
    password: PASSWORD,
    handler,
    // Three new posts, an old post edited, a new comment.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.posts.push(post(230 + k, now - 600000, now - (3 - k) * 60000));
      data.posts[5] = { ...data.posts[5], modified_gmt: gmt(now - 30000), title: { rendered: 'Post 5, edited' } };
      data.comments.push({ ...data.comments[0], id: 20120, date_gmt: gmt(now) });
    },
  };
};

module.exports = { createWordPressApi, ORIGIN };
