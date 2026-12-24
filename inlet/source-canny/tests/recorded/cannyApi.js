'use strict';
// Recorded Canny API for the tests, written by hand in the shape of Canny's
// own API reference (developers.canny.io/api-reference); NOT captured from a
// real account. Every name, address and text in it is made up.
//
// https://canny.io/api, every call a POST with a JSON body that holds the
// secret key (apiKey). Older lists page with limit and skip and answer
// { <things>: [...], hasMore } (categories, tags, posts, changelog entries;
// entries take a skip of at most 1,000); newer ones (/v2/...) page with a
// cursor and answer { items | users | companies: [...], hasNextPage,
// cursor }. Categories, tags, comments and status changes come newest
// first, posts in the order asked for (sort: newest by default, or oldest
// ...), companies by creation. Errors as { error: "..." }; one 429 on the way, with
// Retry-After and { error: "slow down" }.

const crypto = require('node:crypto');

const ORIGIN = 'https://canny.io';
const KEY = 'recorded-canny-secret-api-key';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const ts = (t) => new Date(t).toISOString();
const hex = (kind, k) => crypto.createHash('md5').update(`${kind}:${k}`).digest('hex').slice(0, 24);
const fail = (status, error, headers) => ({ status, headers, json: { error } });
const COUNTS = { boards: 4, categories: 30, tags: 150, posts: 640, comments: 2600, statusChanges: 400, users: 520, companies: 140, entries: 35 };
const STATUSES = ['open', 'under review', 'planned', 'in progress', 'complete', 'closed'];

const createCannyApi = () => {
  let data;
  let calls = 0;

  const board = (k) => ({ id: hex('board', k), created: ts(T0 - (400 - k) * DAY), isPrivate: k === 3, name: ['Feature Requests', 'Bugs', 'Integrations', 'Internal Ideas'][k], postCount: 0, privateComments: k === 3, token: hex('boardToken', k), url: `https://acme.canny.io/admin/board/board-${k}`, urlName: `board-${k}` });
  const company = (k) => ({ id: hex('company', k), created: ts(T0 - 200 * DAY + k * DAY), customFields: k % 3 ? { plan: ['starter', 'growth', 'business'][k % 3] } : {}, domain: k % 7 ? `company${k}.example.com` : null, memberCount: (k % 9) + 1, monthlySpend: k % 4 ? (k % 4) * 250 : null, name: `Company ${k}` });
  const user = (k) => ({
    id: hex('user', k),
    alias: k % 5 ? null : `Guest ${k}`,
    avatarURL: k % 2 ? `https://images.example.com/avatars/${k}.png` : null,
    companies: k % 4 ? [{ ...company(k % COUNTS.companies) }] : [],
    created: ts(T0 - 300 * DAY + k * 12 * HOUR),
    customFields: k % 6 === 0 ? { seats: (k % 50) + 1 } : {},
    email: `person${k}@example.com`,
    isAdmin: k < 6,
    lastActivity: ts(T0 + k * 13 * HOUR),
    name: `Person ${k}`,
    url: `https://acme.canny.io/admin/users/${hex('user', k)}`,
    userID: k % 3 ? `app-user-${k}` : null,
  });
  const userRef = (k) => ({ id: hex('user', k), name: `Person ${k}`, email: `person${k}@example.com`, isAdmin: k < 6, created: ts(T0 - 300 * DAY + k * 12 * HOUR), url: `https://acme.canny.io/admin/users/${hex('user', k)}` });
  const category = (k) => ({ id: hex('category', k), board: board(k % COUNTS.boards), created: ts(T0 - 100 * DAY + k * DAY), name: `Category ${k}`, parentID: k > 20 ? hex('category', k - 20) : null, postCount: k * 2, url: `https://acme.canny.io/admin/board/board-${k % 4}?category=category-${k}` });
  const tag = (k) => ({ id: hex('tag', k), board: board(k % COUNTS.boards), created: ts(T0 - 90 * DAY + k * 6 * HOUR), name: `tag-${k}`, postCount: k % 12, url: `https://acme.canny.io/admin/board/board-${k % 4}?tags=tag-${k}` });
  const post = (k, created) => ({
    id: hex('post', k),
    author: userRef(10 + (k % 400)),
    board: board(k % COUNTS.boards),
    by: k % 9 === 0 ? userRef(k % 6) : null,
    category: k % 3 ? category(k % COUNTS.categories) : null,
    clickup: { linkedTasks: [] },
    commentCount: k % 11,
    created: ts(created),
    customFields: k % 8 === 0 ? [{ id: hex('field', 1), name: 'Impact', value: 'High' }] : [],
    details: `It would be great if ${k} worked with exports.`,
    eta: k % 10 === 0 ? 'March 2026' : null,
    imageURLs: k % 15 === 0 ? [`https://images.example.com/posts/${k}.png`] : [],
    jira: { linkedIssues: k % 20 === 0 ? [{ id: `1000${k}`, key: `PROD-${k}`, url: `https://acme.atlassian.example.com/browse/PROD-${k}` }] : [] },
    linear: { linkedIssueIDs: [] },
    mergeHistory: [],
    owner: k % 4 === 0 ? userRef(k % 6) : null,
    roadmaps: [],
    score: (k * 7) % 90,
    status: STATUSES[k % STATUSES.length],
    statusChangedAt: ts(created + DAY),
    tags: k % 2 ? [tag(k % COUNTS.tags), tag((k + 1) % COUNTS.tags)] : [],
    title: `Idea ${k}`,
    url: `https://acme.canny.io/admin/board/board-${k % 4}/p/idea-${k}`,
  });
  const postRef = (k) => ({ id: hex('post', k), title: `Idea ${k}`, board: board(k % COUNTS.boards), status: STATUSES[k % STATUSES.length], url: `https://acme.canny.io/admin/board/board-${k % 4}/p/idea-${k}` });
  const comment = (k, created) => ({
    id: hex('comment', k),
    author: userRef(10 + (k % 500)),
    board: board(k % COUNTS.boards),
    created: ts(created),
    imageURLs: [],
    internal: k % 10 === 3,
    likeCount: k % 5,
    mentions: k % 25 === 0 ? [userRef(k % 6)] : [],
    parentID: k % 7 === 0 && k > 0 ? hex('comment', k - 1) : null,
    post: postRef(k % COUNTS.posts),
    private: false,
    reactions: k % 3 ? { like: k % 4 } : null,
    status: null,
    value: `Comment ${k}: me too.`,
  });
  const statusChange = (k, created) => ({
    id: hex('statusChange', k),
    changeComment: k % 2 ? { id: hex('changeComment', k), value: `Moved to ${STATUSES[k % STATUSES.length]}.` } : null,
    changer: userRef(k % 6),
    created: ts(created),
    post: postRef(k % COUNTS.posts),
    status: STATUSES[k % STATUSES.length],
  });
  const entry = (k) => ({
    id: hex('entry', k),
    created: ts(T0 + k * 10 * DAY),
    audienceSegments: k % 5 === 0 ? [{ id: hex('segment', 1), name: 'Business plan' }] : [],
    labels: k % 2 ? [{ id: hex('label', 1), created: ts(T0), entryCount: 10, name: 'Exports', url: 'https://acme.canny.io/changelog?labels=exports' }] : [],
    lastSaved: ts(T0 + k * 10 * DAY + HOUR),
    markdownDetails: `**Release ${k}**: things got better.`,
    plaintextDetails: `Release ${k}: things got better.`,
    posts: k % 3 ? [postRef(k)] : [],
    publishedAt: k % 7 === 6 ? null : ts(T0 + k * 10 * DAY + 2 * HOUR),
    reactions: { like: k },
    scheduledFor: null,
    status: k % 7 === 6 ? 'draft' : 'published',
    title: `Release ${k}`,
    types: [['new'], ['improved'], ['fixed'], ['new', 'fixed']][k % 4],
    url: `https://acme.canny.io/changelog/release-${k}`,
  });

  const build = () => {
    // Posts: one every 12 hours from 2024-06; comments: the first 300 in
    // 2024, then one every 4 hours; status changes: the first 40 in 2024,
    // then one every day.
    data = {
      boards: Array.from({ length: COUNTS.boards }, (_, k) => board(k)),
      categories: Array.from({ length: COUNTS.categories }, (_, k) => category(k)),
      tags: Array.from({ length: COUNTS.tags }, (_, k) => tag(k)),
      posts: Array.from({ length: COUNTS.posts }, (_, k) => post(k, T0 - 200 * DAY + k * 12 * HOUR)),
      comments: Array.from({ length: COUNTS.comments }, (_, k) => comment(k, k < 300 ? T0 - (310 - k) * HOUR * 12 : T0 + (k - 300) * 4 * HOUR)),
      statusChanges: Array.from({ length: COUNTS.statusChanges }, (_, k) => statusChange(k, k < 40 ? T0 - (50 - k) * DAY : T0 + (k - 40) * DAY)),
      users: Array.from({ length: COUNTS.users }, (_, k) => user(k)),
      companies: Array.from({ length: COUNTS.companies }, (_, k) => company(k)),
      entries: Array.from({ length: COUNTS.entries }, (_, k) => entry(k)),
    };
  };
  build();

  const newestFirst = (rows) => rows.slice().sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
  const num = (v, dflt) => (v === undefined ? dflt : Number(v));

  // A skip-paged list.
  const skipPage = (body, name, rows, { maxLimit = 10000, maxSkip = Infinity } = {}) => {
    const limit = num(body.limit, 10);
    const skip = num(body.skip, 0);
    if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) return fail(400, 'invalid limit');
    if (!Number.isInteger(skip) || skip < 0 || skip > maxSkip) return fail(400, 'invalid skip');
    return { json: { [name]: rows.slice(skip, skip + limit), hasMore: skip + limit < rows.length } };
  };

  // A cursor-paged list (limit 1 to 100).
  const cursorPage = (body, name, rows, key) => {
    const limit = num(body.limit, 10);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(400, 'invalid limit');
    if (body.cursor === null) return fail(400, 'invalid cursor');
    let offset = 0;
    if (body.cursor !== undefined) {
      let parsed = null;
      try {
        parsed = JSON.parse(Buffer.from(String(body.cursor), 'base64url').toString());
      } catch (error) {
        parsed = null;
      }
      if (!parsed || parsed.k !== key) return fail(400, 'invalid cursor');
      offset = parsed.o;
    }
    const more = offset + limit < rows.length;
    return { json: { [name]: rows.slice(offset, offset + limit), hasNextPage: more, cursor: more ? Buffer.from(JSON.stringify({ o: offset + limit, k: key })).toString('base64url') : null } };
  };

  const handler = (req) => {
    if (req.method !== 'POST') return fail(404, 'not found');
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!String(req.headers['content-type'] || '').includes('application/json')) return fail(400, 'invalid content type');
    if (body.apiKey !== KEY) return fail(401, 'invalid api key');
    calls += 1;
    if (calls === 6) return fail(429, 'slow down', { 'retry-after': '1', 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 1) });
    const p = req.path.replace(/^\/api/, '');
    const byBoard = (rows, pick) => (body.boardID ? rows.filter((r) => pick(r) === body.boardID) : rows);
    switch (p) {
      case '/v1/boards/list':
        return { json: { boards: data.boards.map((b) => ({ ...b, postCount: data.posts.filter((x) => x.board.id === b.id).length })) } };
      case '/v1/categories/list':
        return skipPage(body, 'categories', newestFirst(byBoard(data.categories, (c) => c.board.id)));
      case '/v1/tags/list':
        return skipPage(body, 'tags', newestFirst(byBoard(data.tags, (t) => t.board.id)));
      case '/v1/posts/list': {
        const sort = body.sort || 'newest';
        if (!['newest', 'oldest', 'score', 'statusChanged', 'trending'].includes(sort)) return fail(400, 'invalid sort');
        let rows = byBoard(data.posts, (x) => x.board.id);
        rows = sort === 'oldest' ? rows.slice().sort((a, b) => a.created.localeCompare(b.created)) : newestFirst(rows);
        return skipPage(body, 'posts', rows);
      }
      case '/v2/comments/list':
        return cursorPage(body, 'items', newestFirst(byBoard(data.comments, (c) => c.board.id)), 'comments');
      case '/v2/status_changes/list':
        return cursorPage(body, 'items', newestFirst(byBoard(data.statusChanges, (s) => s.post.board.id)), 'statusChanges');
      case '/v2/users/list':
        return cursorPage(body, 'users', data.users, 'users');
      case '/v2/companies/list':
        return cursorPage(body, 'companies', data.companies.slice().sort((a, b) => a.created.localeCompare(b.created)), 'companies');
      case '/v1/entries/list': {
        const sort = body.sort || 'nonPublishedFirst';
        if (!['created', 'lastSaved', 'publishedAt', 'nonPublishedFirst'].includes(sort)) return fail(400, 'invalid sort');
        const rows = data.entries.slice().sort((a, b) => b.created.localeCompare(a.created));
        return skipPage(body, 'entries', rows, { maxLimit: 10000, maxSkip: 1000 });
      }
      default:
        return fail(404, 'not found');
    }
  };

  return {
    key: KEY,
    handler,
    data: () => data,
    hex,
    // Two new posts and one moved to complete; five new comments; two new
    // status changes; a new user, a new company and a new changelog entry.
    advance: () => {
      const now = Date.now();
      data.posts.push(post(COUNTS.posts, now - 2 * HOUR), post(COUNTS.posts + 1, now - HOUR));
      Object.assign(data.posts[5], { status: 'complete', statusChangedAt: ts(now - 30 * MINUTE) });
      for (let j = 0; j < 5; j += 1) data.comments.push(comment(COUNTS.comments + j, now - (5 - j) * 10 * MINUTE));
      data.statusChanges.push(statusChange(COUNTS.statusChanges, now - 31 * MINUTE), statusChange(COUNTS.statusChanges + 1, now - 30 * MINUTE));
      data.statusChanges[data.statusChanges.length - 1].post = postRef(5);
      data.statusChanges[data.statusChanges.length - 1].status = 'complete';
      data.users.push(user(COUNTS.users));
      data.companies.push({ ...company(COUNTS.companies), created: ts(now - HOUR) });
      data.entries.push({ ...entry(COUNTS.entries), created: ts(now - HOUR) });
    },
  };
};

module.exports = { createCannyApi, ORIGIN, T0, COUNTS };
