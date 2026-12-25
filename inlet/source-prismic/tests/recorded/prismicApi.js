'use strict';
// Recorded Prismic Document API (v2) for the tests, written by hand in the
// shape of Prismic's Document API reference (prismic.io/docs/rest-api); NOT
// captured from a real repository. Every name in it is made up.
//
// https://<repo>.cdn.prismic.io/api/v2 answers { refs, languages, types, ... };
// /api/v2/documents/search takes ref (required), q, orderings, lang, page and
// pageSize (at most 100), and answers { page, total_pages, results }. A
// private API wants access_token. This fake understands only the one
// date.after predicate the connector sends. Errors are { message } or
// { error }; one 429 on the way.

const ORIGIN = 'https://acme-site.cdn.prismic.io';
const TOKEN = 'MC5recorded-prismic-token.000000000000';
const MASTER = 'Y-master-ref-1';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, '+0000');

const createPrismicApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const doc = (k, t) => ({ id: `Doc${String(k).padStart(4, '0')}`, uid: `page-${k}`, url: null, type: k % 5 ? 'blog_post' : 'page', href: `${ORIGIN}/api/v2/documents/search?ref=${MASTER}`, tags: k % 2 ? ['news'] : [], first_publication_date: iso(NOW - 300 * DAY), last_publication_date: iso(t), slugs: [`page-${k}`], linked_documents: [], lang: k % 4 === 3 ? 'fr-fr' : 'en-us', alternate_languages: [], data: { title: [{ type: 'heading1', text: `Page ${k}`, spans: [] }] } });
  // 330 documents, three published a day over the last 110 days.
  const docs = Array.from({ length: 330 }, (_, k) => doc(k, NOW - (109 - Math.floor(k / 3)) * DAY + (k % 3) * 3600000));

  const handler = (req) => {
    calls += 1;
    if (req.query.get('access_token') !== TOKEN) return { status: 401, json: { error: 'Invalid access token', oauth_initiate: 'https://acme-site.prismic.io/auth' } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/api/v2') {
      return { json: { refs: [{ id: 'master', ref: MASTER, label: 'Master', isMasterRef: true }, { id: 'rel-1', ref: 'Y-release-1', label: 'Spring launch', scheduledAt: NOW + 30 * DAY }], languages: [{ id: 'en-us', name: 'English - United States' }, { id: 'fr-fr', name: 'French - France' }], types: { page: 'Page', blog_post: 'Blog post' }, tags: ['news'], bookmarks: {}, forms: {} } };
    }
    if (req.path !== '/api/v2/documents/search') return { status: 404, json: { message: 'Not found' } };
    if (req.query.get('ref') !== MASTER) return { status: 400, json: { message: 'Ref not found. Ensure you have the correct ref and try again.' } };
    if (req.query.get('lang') !== '*') return { status: 400, json: { message: 'This fake wants lang=*' } };
    const m = /^\[\[date\.after\(document\.last_publication_date,"(\d{4}-\d{2}-\d{2})"\)\]\]$/.exec(req.query.get('q') || '');
    if (!m) return { status: 400, json: { message: 'This fake does not understand the predicate' } };
    const after = Date.parse(m[1]) + DAY; // after the end of that day
    const rows = docs.filter((d) => Date.parse(d.last_publication_date.replace('+0000', 'Z')) >= after)
      .sort((a, b) => (a.last_publication_date === b.last_publication_date ? (a.id < b.id ? -1 : 1) : (a.last_publication_date < b.last_publication_date ? -1 : 1)));
    const size = Number(req.query.get('pageSize') || 20);
    if (size > 100) return { status: 400, json: { message: 'pageSize must be at most 100' } };
    const page = Number(req.query.get('page') || 1);
    const pages = Math.max(1, Math.ceil(rows.length / size));
    return { json: { page, results_per_page: size, results_size: Math.min(size, Math.max(0, rows.length - (page - 1) * size)), total_results_size: rows.length, total_pages: pages, next_page: page < pages ? 'next' : null, prev_page: null, results: rows.slice((page - 1) * size, page * size) } };
  };

  return {
    token: TOKEN,
    handler,
    // A document published again today.
    advance: () => { docs[12].last_publication_date = iso(NOW + 5 * 3600000); },
  };
};

module.exports = { createPrismicApi, ORIGIN };
