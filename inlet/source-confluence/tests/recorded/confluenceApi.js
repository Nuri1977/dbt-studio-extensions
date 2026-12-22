'use strict';
// Recorded Confluence Cloud REST API (v2) for the tests, written from
// Atlassian's API reference and served the way it documents: a site at
// rosetta-test.atlassian.net, HTTP Basic sign-in with an Atlassian account's
// email and API token (anything else is a 401), spaces, pages (current and
// archived), blog posts, footer and inline comments, attachments, labels and
// the pages of each label, as { results, _links: { next, base } } with an
// opaque cursor in the next link (also sent as a Link header), limit up to
// 250, sort (id, created-date, modified-date, title, with - for newest
// first), status as a comma-separated list, body-format=storage for the
// content, errors as { errors: [{ status, code, title, detail }] }, and one
// 429 with Retry-After. Not captured from a real site.

const EMAIL = 'reader@example.com';
const TOKEN = 'recorded-confluence-api-token';
const SITE = 'https://rosetta-test.atlassian.net';
const AUTH = `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')}`;
const MIN = 60000;
const T0 = Date.parse('2025-02-03T08:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const ACCOUNTS = Array.from({ length: 6 }, (_, k) => `712020:0000000${k}-aaaa-bbbb-cccc-00000000000${k}`);

const createConfluenceApi = () => {
  let spaces;
  let pages;
  let blogposts;
  let footer;
  let inline;
  let attachments;
  let labels;
  let pageLabels;
  let calls = 0;
  let nextId = 0;
  const id = () => {
    nextId += 1;
    return String(98300000 + nextId);
  };
  const version = (number, at, k) => ({ createdAt: iso(at), message: number > 1 && k % 3 === 0 ? 'Fixed a typo' : '', number, minorEdit: number > 1 && k % 2 === 0, authorId: ACCOUNTS[k % ACCOUNTS.length] });

  const makePage = (k, at) => {
    const space = spaces[k % 3];
    const pid = id();
    const parent = k % 10 === 0 || !pages.length ? null : pages[Math.max(0, pages.length - 1 - (k % 7))];
    return { id: pid, status: k % 31 === 0 ? 'archived' : 'current', title: `Page ${k} in ${space.key}`, spaceId: space.id, parentId: parent ? parent.id : space.homepageId, parentType: 'page', position: k % 50, authorId: ACCOUNTS[k % 6], ownerId: ACCOUNTS[k % 6], lastOwnerId: null, createdAt: iso(at - 2 * 24 * 60 * MIN), version: version(1 + (k % 4), at, k), storage: `<p>Notes for page ${k}.</p>`, _links: { webui: `/spaces/${space.key}/pages/${pid}/Page+${k}`, editui: `/pages/resumedraft.action?draftId=${pid}`, tinyui: `/x/${pid.slice(-5)}` } };
  };
  const makeBlog = (k, at) => {
    const space = spaces[k % 3];
    const bid = id();
    return { id: bid, status: 'current', title: `Update ${k}`, spaceId: space.id, authorId: ACCOUNTS[k % 6], createdAt: iso(at - 60 * MIN), version: version(1 + (k % 2), at, k), storage: `<p>This week ${k}.</p>`, _links: { webui: `/spaces/${space.key}/blog/2025/02/03/${bid}/Update+${k}`, editui: `/pages/resumedraft.action?draftId=${bid}`, tinyui: `/x/${bid.slice(-5)}` } };
  };
  const makeFooter = (k, at) => {
    const cid = id();
    const onBlog = k % 10 === 9;
    const parentComment = k % 5 === 3 && footer.length ? footer[footer.length - 1] : null;
    const host = onBlog ? blogposts[k % blogposts.length] : pages[k % pages.length];
    const base = { id: cid, status: 'current', title: `Re: ${host.title}`, version: version(1, at, k), storage: `<p>Comment ${k}</p>`, _links: { webui: `${host._links.webui}?focusedCommentId=${cid}#comment-${cid}` } };
    if (parentComment) return { ...base, parentCommentId: parentComment.id, ...(parentComment.blogPostId ? { blogPostId: parentComment.blogPostId } : { pageId: parentComment.pageId }) };
    return { ...base, ...(onBlog ? { blogPostId: host.id } : { pageId: host.id }) };
  };
  const makeInline = (k, at) => {
    const cid = id();
    const host = pages[(k * 3) % pages.length];
    return { id: cid, status: 'current', title: `Re: ${host.title}`, pageId: host.id, resolutionStatus: k % 4 === 0 ? 'resolved' : 'open', properties: { inlineMarkerRef: `ref-${cid}`, inlineOriginalSelection: `selected words ${k}` }, version: version(1, at, k), storage: `<p>Inline ${k}</p>`, _links: { webui: `${host._links.webui}?focusedCommentId=${cid}` } };
  };
  const makeAttachment = (k, at) => {
    const aid = `att${id()}`;
    const host = pages[(k * 7) % pages.length];
    const kind = [['image/png', 'PNG Image', 'png'], ['application/pdf', 'PDF Document', 'pdf'], ['text/csv', 'CSV File', 'csv']][k % 3];
    return { id: aid, status: 'current', title: `file-${k}.${kind[2]}`, createdAt: iso(at), pageId: host.id, mediaType: kind[0], mediaTypeDescription: kind[1], comment: k % 4 ? '' : 'Latest export', fileId: `a1b2c3d4-0000-4000-8000-${String(k).padStart(12, '0')}`, fileSize: 1024 * (k + 1), webuiLink: `/pages/viewpageattachments.action?pageId=${host.id}&preview=/${host.id}/${aid}/file-${k}.${kind[2]}`, downloadLink: `/download/attachments/${host.id}/file-${k}.${kind[2]}?version=1&api=v2`, version: version(1, at, k), _links: { webui: `/pages/viewpageattachments.action?pageId=${host.id}` } };
  };

  const build = () => {
    nextId = 0;
    calls = 0;
    spaces = [['ENG', 'Engineering', 'global'], ['OPS', 'Operations', 'global'], ['HR', 'People', 'global'], ['~712020', 'Reader', 'personal']].map(([key, name, type], k) => ({ id: String(65500 + k), key, name, type, status: 'current', authorId: ACCOUNTS[0], spaceOwnerId: ACCOUNTS[k % 2], homepageId: String(65600 + k), createdAt: iso(T0 - 400 * 24 * 60 * MIN + k * 60 * MIN), description: { plain: { value: `${name} space`, representation: 'plain' } }, icon: null, _links: { webui: `/spaces/${key}` } }));
    pages = [];
    for (let k = 0; k < 620; k += 1) pages.push(makePage(k, T0 + k * 11 * MIN));
    blogposts = Array.from({ length: 45 }, (_, k) => makeBlog(k, T0 + k * 97 * MIN + 30000));
    footer = [];
    for (let k = 0; k < 300; k += 1) footer.push(makeFooter(k, T0 + k * 23 * MIN + 7000));
    inline = Array.from({ length: 80 }, (_, k) => makeInline(k, T0 + k * 41 * MIN + 3000));
    attachments = Array.from({ length: 140 }, (_, k) => makeAttachment(k, T0 + k * 37 * MIN + 5000));
    labels = ['docs', 'runbook', 'how-to', 'decision', 'meeting-notes', 'archive', 'onboarding', 'api', 'security'].map((name, k) => ({ id: String(4100 + k), name, prefix: k === 8 ? 'my' : 'global' }));
    // docs on 260 pages (two pages of answers), then fewer for each label.
    pageLabels = labels.map((l, k) => pages.filter((p, i) => (k === 0 ? i % 2 === 0 && i < 520 : i % (k + 9) === 0)).map((p) => p.id));
  };
  build();

  const error = (status, code, title, detail = null, headers) => ({ status, headers, json: { errors: [{ status, code, title, detail }] } });
  const SORTS = { id: (x) => Number(String(x.id).replace(/\D/g, '')), 'created-date': (x) => Date.parse(x.createdAt || x.version.createdAt), 'modified-date': (x) => Date.parse(x.version.createdAt), title: (x) => x.title };

  // One page of a list, Atlassian's way.
  const list = (req, rows, { sorts = true, path = req.path, statuses = null } = {}) => {
    const q = req.query;
    const limit = Number(q.get('limit') || 25);
    if (!(limit >= 1 && limit <= 250)) return error(400, 'INVALID_REQUEST_PARAMETER', 'Provided value for \'limit\' is not valid.', 'limit must be between 1 and 250');
    let out = rows.slice();
    if (statuses) {
      const wanted = (q.get('status') || statuses.default).split(',');
      if (wanted.some((s) => !statuses.allowed.includes(s))) return error(400, 'INVALID_REQUEST_PARAMETER', 'Provided value for \'status\' is not valid.');
      out = out.filter((r) => wanted.includes(r.status));
    }
    const sort = sorts ? q.get('sort') || 'id' : 'id';
    const key = SORTS[sort.replace(/^-/, '')];
    if (!key) return error(400, 'INVALID_REQUEST_PARAMETER', 'Provided value for \'sort\' is not valid.');
    out.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return (x < y ? -1 : x > y ? 1 : 0) || SORTS.id(a) - SORTS.id(b);
    });
    if (sort.startsWith('-')) out.reverse();
    let offset = 0;
    if (q.get('cursor')) {
      try {
        offset = JSON.parse(Buffer.from(q.get('cursor'), 'base64url').toString()).after;
      } catch (e) {
        return error(400, 'INVALID_REQUEST_PARAMETER', 'Provided value for \'cursor\' is not valid.');
      }
    }
    const pageRows = out.slice(offset, offset + limit);
    const headers = {};
    const links = { base: `${SITE}/wiki` };
    if (offset + limit < out.length) {
      const next = new URLSearchParams(q);
      next.set('cursor', Buffer.from(JSON.stringify({ after: offset + limit })).toString('base64url'));
      links.next = `${path}?${next.toString().replace(/%2C/g, ',')}`;
      headers.link = `<${links.next}>; rel="next", <${SITE}/wiki>; rel="base"`;
    }
    return { headers, json: { results: pageRows, _links: links } };
  };

  const withBody = (req, rows) => {
    const storage = req.query.get('body-format') === 'storage';
    if (req.query.get('body-format') && !storage && req.query.get('body-format') !== 'atlas_doc_format') return null;
    return rows.map(({ storage: value, ...r }) => ({ ...r, body: storage ? { storage: { representation: 'storage', value } } : {} }));
  };

  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { errors: [{ status: 401, code: 'UNAUTHORIZED', title: 'Unauthorized', detail: null }] } };
    calls += 1;
    if (calls === 5) return error(429, 'TOO_MANY_REQUESTS', 'Rate limit exceeded', null, { 'retry-after': '1' });
    const p = req.path.replace(/^\/wiki\/api\/v2/, '');
    const rowsWithBody = (rows) => withBody(req, rows) || error(400, 'INVALID_REQUEST_PARAMETER', 'Provided value for \'body-format\' is not valid.');
    if (p === '/spaces') return list(req, spaces);
    if (p === '/pages') {
      const rows = rowsWithBody(pages);
      return Array.isArray(rows) ? list(req, rows, { statuses: { default: 'current', allowed: ['current', 'archived', 'deleted', 'trashed'] } }) : rows;
    }
    if (p === '/blogposts') {
      const rows = rowsWithBody(blogposts);
      return Array.isArray(rows) ? list(req, rows, { statuses: { default: 'current', allowed: ['current', 'deleted', 'trashed'] } }) : rows;
    }
    if (p === '/footer-comments' || p === '/inline-comments') {
      const rows = rowsWithBody(p === '/footer-comments' ? footer : inline);
      return Array.isArray(rows) ? list(req, rows) : rows;
    }
    if (p === '/attachments') return list(req, attachments);
    if (p === '/labels') return list(req, labels);
    const m = /^\/labels\/(\d+)\/pages$/.exec(p);
    if (m) {
      const k = labels.findIndex((l) => l.id === m[1]);
      if (k < 0) return error(404, 'NOT_FOUND', 'Not Found');
      const rows = withBody(req, pageLabels[k].map((pid) => pages.find((x) => x.id === pid)));
      return list(req, rows);
    }
    return error(404, 'NOT_FOUND', 'Not Found');
  };

  return {
    email: EMAIL,
    token: TOKEN,
    handler,
    reset: build,
    // 6 pages edited and 3 new, 2 new blog posts, 4 new footer comments, one
    // inline comment resolved, 2 new attachments, one more page labelled docs.
    advance: () => {
      const now = Date.now() - 10 * MIN;
      [10, 100, 200, 300, 400, 500].forEach((i, k) => {
        const page = pages[i];
        page.version = version(page.version.number + 1, now + k * 1000, i);
        page.title = `${page.title} (edited)`;
      });
      for (let k = 0; k < 3; k += 1) pages.push(makePage(620 + k, now + 10000 + k * 1000));
      for (let k = 0; k < 2; k += 1) blogposts.push(makeBlog(45 + k, now + 20000 + k * 1000));
      for (let k = 0; k < 4; k += 1) footer.push(makeFooter(300 + k, now + 30000 + k * 1000));
      const c = inline[10];
      c.resolutionStatus = 'resolved';
      c.version = version(2, now + 40000, 10);
      for (let k = 0; k < 2; k += 1) attachments.push(makeAttachment(140 + k, now + 50000 + k * 1000));
      pageLabels[0].push(pages[pages.length - 1].id);
    },
  };
};

module.exports = { createConfluenceApi };
