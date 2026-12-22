'use strict';
// Recorded Notion API for the tests: users, pages and data sources in the
// shape of Notion's API reference (version 2026-03-11: in_trash, data
// sources), served the way the endpoints answer: GET /v1/users with
// start_cursor and page_size, POST /v1/search with a filter on the object
// type, a sort on last_edited_time and the cursor in the body (a
// start_cursor of null is refused, as Notion does), next_cursor and has_more,
// the Notion-Version header, a bearer token, and one 429 with Retry-After.
// Not captured from a real account.

const SECRET = 'ntn_recorded000000000000000000000000000000000000';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MIN = 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const uuid = (prefix, n) => `${prefix}${String(n).padStart(4, '0')}-0000-4000-8000-000000000000`.slice(0, 36);
const rich = (text) => [{ type: 'text', text: { content: text, link: null }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }, plain_text: text, href: null }];

const dataSource = (i, edited) => ({
  object: 'data_source', id: uuid('d5', i), created_time: iso(T0 + i * 86400000), last_edited_time: iso(edited || T0 + i * 86400000 + 3600000), created_by: { object: 'user', id: uuid('a0', 1) }, last_edited_by: { object: 'user', id: uuid('a0', 1 + (i % 5)) },
  title: rich(['Tasks', 'Customers', 'Meetings', 'Docs'][i % 4] + ` ${i}`), description: rich(i % 2 ? 'Tracked by the team' : ''), icon: { type: 'emoji', emoji: '📋' }, cover: null,
  properties: { Name: { id: 'title', name: 'Name', type: 'title', title: {} }, Status: { id: 'a%3Ab', name: 'Status', type: 'status', status: { options: [{ id: '1', name: 'Done', color: 'green' }] } }, Due: { id: 'c%3Ad', name: 'Due', type: 'date', date: {} } },
  parent: { type: 'database_id', database_id: uuid('db', i) }, database_parent: { type: 'page_id', page_id: uuid('p0', 1) }, is_inline: false, in_trash: false, url: `https://www.notion.so/${uuid('db', i).replace(/-/g, '')}`, public_url: null,
});

const page = (i, edited) => {
  const inSource = i % 3 !== 0;
  const created = T0 + i * 90 * MIN;
  return {
    object: 'page', id: uuid('p0', i), created_time: iso(created), last_edited_time: iso(edited || created + (i % 7) * MIN), created_by: { object: 'user', id: uuid('a0', 1 + (i % 5)) }, last_edited_by: { object: 'user', id: uuid('a0', 1 + (i % 5)) },
    cover: null, icon: i % 4 ? null : { type: 'emoji', emoji: '📄' }, in_trash: i % 50 === 0, is_locked: false,
    parent: inSource ? { type: 'data_source_id', data_source_id: uuid('d5', 1 + (i % 12)), database_id: uuid('db', 1 + (i % 12)) } : { type: 'page_id', page_id: uuid('p0', 1) },
    properties: inSource
      ? { Name: { id: 'title', type: 'title', title: rich(`Task ${i}`) }, Status: { id: 'a%3Ab', type: 'status', status: { id: '1', name: i % 2 ? 'Done' : 'In progress', color: 'green' } }, Due: { id: 'c%3Ad', type: 'date', date: { start: iso(created).slice(0, 10), end: null, time_zone: null } } }
      : { title: { id: 'title', type: 'title', title: rich(`Note ${i}`) } },
    url: `https://www.notion.so/Page-${i}-${uuid('p0', i).replace(/-/g, '')}`, public_url: null,
  };
};

const user = (i) => (i <= 35
  ? { object: 'user', id: uuid('a0', i), type: 'person', name: `Person ${i}`, avatar_url: null, person: { email: `person${i}@example.com` } }
  : { object: 'user', id: uuid('b0', i), type: 'bot', name: `Bot ${i}`, avatar_url: null, bot: { owner: { type: 'workspace', workspace: true }, workspace_name: 'Rosetta' } });

const createNotionApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = { users: Array.from({ length: 40 }, (_, k) => user(k + 1)), pages: Array.from({ length: 450 }, (_, k) => page(k + 1)), sources: Array.from({ length: 12 }, (_, k) => dataSource(k + 1)) };
  };
  build();
  const enc = (n) => Buffer.from(`c${n}`).toString('base64url');
  const dec = (s) => Number(Buffer.from(s, 'base64url').toString().slice(1));
  const invalid = (message) => ({ status: 400, json: { object: 'error', status: 400, code: 'validation_error', message } });
  const list = (rows, cursor, size) => {
    const from = cursor ? dec(cursor) : 0;
    const results = rows.slice(from, from + size);
    const more = from + size < rows.length;
    return { object: 'list', results, next_cursor: more ? enc(from + size) : null, has_more: more, type: 'page_or_data_source' };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${SECRET}`) return { status: 401, json: { object: 'error', status: 401, code: 'unauthorized', message: 'API token is invalid.' } };
    if (req.headers['notion-version'] !== '2026-03-11') return invalid('Notion-Version header failed validation.');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { object: 'error', status: 429, code: 'rate_limited', message: 'You have been rate limited. Please try again in a few minutes.' } };
    if (req.method === 'GET' && req.path === '/v1/users/me') return { json: { object: 'user', id: uuid('b0', 99), name: 'Rosetta Inlet', type: 'bot', bot: { owner: { type: 'workspace', workspace: true }, workspace_name: 'Rosetta' } } };
    if (req.method === 'GET' && req.path === '/v1/users') {
      const size = Math.min(Number(req.query.get('page_size') || 100), 100);
      return { json: { ...list(data.users, req.query.get('start_cursor'), Math.min(size, 25)), type: 'user', user: {} } };
    }
    if (req.method === 'POST' && req.path === '/v1/search') {
      const b = req.body || {};
      if ('start_cursor' in b && typeof b.start_cursor !== 'string') return invalid(`body failed validation: body.start_cursor should be a string or \`undefined\`, instead was \`${JSON.stringify(b.start_cursor)}\`.`);
      if (!b.filter || b.filter.property !== 'object' || !['page', 'data_source'].includes(b.filter.value)) return invalid('body failed validation: body.filter.value should be `"page"` or `"data_source"`.');
      const rows = (b.filter.value === 'page' ? data.pages : data.sources).slice();
      const dir = b.sort && b.sort.direction === 'ascending' ? 1 : -1;
      rows.sort((x, y) => dir * (Date.parse(x.last_edited_time) - Date.parse(y.last_edited_time)) || (x.id < y.id ? -1 : 1));
      return { json: list(rows, b.start_cursor, Math.min(Number(b.page_size || 100), 100)) };
    }
    return { status: 400, json: { object: 'error', status: 400, code: 'invalid_request_url', message: 'Invalid request URL.' } };
  };

  return {
    secret: SECRET,
    handler,
    reset: build,
    // Six pages edited, three new pages and one data source renamed, minutes ago.
    advance: () => {
      const now = Date.now() - 3 * MIN;
      for (const i of [5, 6, 7, 100, 200, 300]) {
        const p = data.pages[i - 1];
        p.last_edited_time = iso(now + i);
        if (p.properties.Status) p.properties.Status.status.name = 'Done';
      }
      for (let k = 1; k <= 3; k += 1) data.pages.push(page(450 + k, now + 1000 + k));
      data.pages[450].created_time = iso(now);
      Object.assign(data.sources[3], { title: rich('Customers (renamed)'), last_edited_time: iso(now + 2000) });
    },
  };
};

module.exports = { createNotionApi, SECRET };
