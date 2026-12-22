'use strict';
// Recorded monday.com GraphQL API for the tests: an account with two
// workspaces, 25 users, five boards (one archived, one deleted, one a
// document) with their columns, groups and items, and updates, in the shape
// of monday.com's API reference for version 2026-10, served the way the API
// answers: POST /v2 with a query and variables, the token in Authorization
// (no Bearer), the API-Version header, limit and page on lists, items_page
// and next_items_page with a cursor (limit at most 500), application errors
// as HTTP 200 with an errors list, and one 429 complexity answer with
// Retry-After. The test server reads only the parts of each query it needs.
// Not captured from a real account.

const TOKEN = 'recorded-monday-api-token';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString();

// id, name, state, type, items, workspace
const BOARDS = [
  ['5000000001', 'Roadmap', 'active', 'board', 1200, '9000001'],
  ['5000000002', 'Leads', 'active', 'board', 300, '9000001'],
  ['5000000003', 'Q4 launch', 'archived', 'board', 40, '9000002'],
  ['5000000004', 'Old board', 'deleted', 'board', 15, '9000002'],
  ['5000000005', 'Meeting notes', 'active', 'document', 0, '9000001'],
];

const createMondayApi = () => {
  let items;
  let updates;
  let calls = 0;
  const cursors = new Map();
  const item = (b, k, at) => ({ id: String(7000000000 + b * 100000 + k), name: `Item ${k} on ${BOARDS[b][1]}`, state: k % 40 === 0 ? 'archived' : 'active', created_at: iso(at), updated_at: iso(at + (k % 9) * HOUR), creator_id: String(60000000 + (k % 25)), group: { id: ['topics', 'new_group', 'done'][k % 3], title: ['Planned', 'In progress', 'Done'][k % 3] }, column_values: [{ id: 'status', type: 'status', text: ['Working on it', 'Done', 'Stuck'][k % 3], value: JSON.stringify({ index: k % 3 }) }, { id: 'person', type: 'people', text: `User ${k % 25}`, value: JSON.stringify({ personsAndTeams: [{ id: 60000000 + (k % 25), kind: 'person' }] }) }, { id: 'date4', type: 'date', text: iso(at + 72 * HOUR).slice(0, 10), value: JSON.stringify({ date: iso(at + 72 * HOUR).slice(0, 10) }) }] });
  const build = () => {
    items = BOARDS.map(([, , , , n], b) => Array.from({ length: n }, (_, k) => item(b, k + 1, T0 + (b * 2000 + k) * HOUR)));
    updates = Array.from({ length: 230 }, (_, k) => ({ id: String(8000000000 + k), item_id: items[0][k % 1200].id, creator_id: String(60000000 + (k % 25)), body: `<p>Update ${k}</p>`, text_body: `Update ${k}`, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) })).reverse();
    cursors.clear();
  };
  build();
  const users = Array.from({ length: 25 }, (_, k) => ({ id: String(60000000 + k), name: `User ${k}`, email: `user${k}@example.com`, title: k % 3 ? null : 'Analyst', kind: k === 0 ? 'admin' : k > 22 ? 'guest' : 'member', status: k === 24 ? 'inactive' : 'active', created_at: iso(T0 - k * 24 * HOUR), last_activity: iso(T0 + k * HOUR), time_zone_identifier: 'Europe/Skopje' }));
  const workspaces = [{ id: '9000001', name: 'Main workspace', kind: 'open', description: null, state: 'active', created_at: iso(T0 - 400 * 24 * HOUR) }, { id: '9000002', name: 'Marketing', kind: 'closed', description: 'Campaigns', state: 'active', created_at: iso(T0 - 100 * 24 * HOUR) }];
  const board = ([id, name, state, type, n, ws], b) => ({ id, name, description: b ? null : 'What we build next', state, type, board_kind: b === 1 ? 'private' : 'public', workspace_id: ws, board_folder_id: null, items_count: n, url: `https://rosetta.monday.com/boards/${id}`, updated_at: iso(T0 + b * HOUR), owners: [{ id: '60000000' }], columns: [{ id: 'name', title: 'Name', type: 'name', description: null, archived: false, settings_str: '{}' }, { id: 'status', title: 'Status', type: 'status', description: null, archived: false, settings_str: '{"labels":{"0":"Working on it","1":"Done","2":"Stuck"}}' }, { id: 'person', title: 'Owner', type: 'people', description: null, archived: false, settings_str: '{}' }, { id: 'date4', title: 'Due', type: 'date', description: null, archived: false, settings_str: '{}' }], groups: [{ id: 'topics', title: 'Planned', color: '#579bfc', position: '65536', archived: false, deleted: false }, { id: 'new_group', title: 'In progress', color: '#fdab3d', position: '131072', archived: false, deleted: false }, { id: 'done', title: 'Done', color: '#00c875', position: '196608', archived: false, deleted: false }] });

  const listPage = (vars, rows, limit) => {
    const pageNo = Number(vars.page || 1);
    return rows.slice((pageNo - 1) * limit, pageNo * limit);
  };
  const itemsPage = (b, from, limit) => {
    const rows = items[b].slice(from, from + limit);
    let cursor = null;
    if (from + limit < items[b].length) {
      cursor = `MSw1MDAwMDAwMDAx${b}x${from + limit}x${Math.random().toString(36).slice(2, 10)}`;
      cursors.set(cursor, [b, from + limit]);
    }
    return { cursor, items: rows };
  };

  const handler = (req) => {
    if (req.headers.authorization !== TOKEN) return { status: 401, json: { errors: [{ message: 'Unauthorized', extensions: { code: 'UNAUTHORIZED', status_code: 401 } }] } };
    if (req.headers['api-version'] !== '2026-10') return { status: 400, json: { errors: [{ message: 'API version is required', extensions: { code: 'API_VERSION_REQUIRED' } }] } };
    if (req.method !== 'POST' || req.path !== '/v2') return { status: 404, json: { error_message: 'Not found' } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Complexity budget exhausted', extensions: { code: 'COMPLEXITY_BUDGET_EXHAUSTED', retry_in_seconds: 1 } }] } };
    const { query = '', variables = {} } = req.body || {};
    const limit = Number((/\(limit: (\d+)/.exec(query) || [])[1] || 25);
    if (/next_items_page/.test(query)) {
      const at = cursors.get(variables.cursor);
      if (!at) return { json: { data: { next_items_page: null }, errors: [{ message: 'Cursor is invalid or expired', extensions: { code: 'CursorException' } }] } };
      return { json: { data: { next_items_page: itemsPage(at[0], at[1], limit) } } };
    }
    if (/items_page/.test(query)) {
      if (limit > 500) return { json: { errors: [{ message: 'Limit is too high', extensions: { code: 'InvalidArgumentException' } }] } };
      const ids = [].concat(variables.board || []);
      return { json: { data: { boards: BOARDS.map((x, b) => [x, b]).filter(([x]) => ids.includes(x[0])).map(([, b]) => ({ items_page: itemsPage(b, 0, limit) })) } } };
    }
    if (/\bme\b/.test(query)) return { json: { data: { me: { name: 'User 0', email: 'user0@example.com' }, account: { name: 'Rosetta', slug: 'rosetta' } } } };
    if (/workspaces/.test(query)) return { json: { data: { workspaces: listPage(variables, workspaces, limit) } } };
    if (/users/.test(query)) return { json: { data: { users: listPage(variables, users, limit) } } };
    if (/updates/.test(query)) return { json: { data: { updates: listPage(variables, updates, limit) } } };
    if (/boards/.test(query)) {
      const state = (/state: (\w+)/.exec(query) || [])[1] || 'active';
      const ids = variables.ids ? [].concat(variables.ids) : null;
      const rows = BOARDS.map(board).filter((x) => (state === 'all' || x.state === state) && (!ids || ids.includes(x.id)));
      return { json: { data: { boards: listPage(variables, rows, limit) } } };
    }
    return { json: { errors: [{ message: 'Parse error on query', extensions: { code: 'GRAPHQL_PARSE_ERROR' } }] } };
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // 4 new items on the first board, one changed on the second, 3 new updates.
    advance: () => {
      const now = Date.now() - 5 * 60000;
      for (let k = 1; k <= 4; k += 1) items[0].push(item(0, 1200 + k, now + k * 1000));
      Object.assign(items[1][9], { name: 'Item 10 on Leads (renamed)', updated_at: iso(now) });
      for (let k = 0; k < 3; k += 1) updates.unshift({ id: String(8000001000 + k), item_id: items[0][0].id, creator_id: '60000001', body: '<p>New</p>', text_body: 'New', created_at: iso(now + k), updated_at: iso(now + k) });
    },
  };
};

module.exports = { createMondayApi };
