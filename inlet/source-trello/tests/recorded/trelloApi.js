'use strict';
// Recorded Trello REST API for the tests: three boards (one closed) with
// lists, cards, checklists, labels, members and actions in the shape of
// Trello's API reference, served the way the endpoints answer: plain JSON
// lists, filter=open|all on boards, fields, actions newest first with limit
// (at most 1000), since and before (an action ID), the OAuth header with the
// key and token, refused credentials as a text 401, and one 429. Not captured
// from a real account.

const KEY = 'recorded-trello-key';
const TOKEN = 'recorded-trello-token';
const AUTH = `OAuth oauth_consumer_key="${KEY}", oauth_token="${TOKEN}"`;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();
// Trello IDs start with the time they were made, in seconds, as hex.
let counter = 0;
const idAt = (ms) => {
  counter += 1;
  return `${Math.floor(ms / 1000).toString(16).padStart(8, '0')}${counter.toString(16).padStart(16, '0')}`;
};

// open/closed, lists, cards, checklists, labels, members, actions
const BOARDS = [[false, 5, 140, 20, 4, 2300], [false, 3, 30, 3, 2, 200], [true, 2, 12, 0, 1, 40]];

const fieldsOf = (req, obj) => {
  const fields = (req.query.get('fields') || '').split(',').filter(Boolean);
  if (!fields.length) return obj;
  const out = { id: obj.id };
  for (const f of fields) if (f in obj) out[f] = obj[f];
  return out;
};

const createTrelloApi = () => {
  let boards;
  let calls = 0;
  const card = (b, k, board, lists, at) => ({ id: idAt(at), name: `Card ${k} on ${board.name}`, desc: k % 4 ? '' : 'Details inside.', closed: k % 15 === 0, idBoard: board.id, idList: lists[k % lists.length].id, idMembers: k % 3 ? [`5f00000000000000000000${String(b * 10 + (k % 4)).padStart(2, '0')}`] : [], idLabels: k % 5 ? [] : [board.labels[0].id], pos: k * 16384, due: k % 6 ? null : iso(at + 7 * 1440 * MIN), dueComplete: k % 12 === 0, start: null, url: `https://trello.com/c/x${b}${k}/card-${k}`, shortUrl: `https://trello.com/c/x${b}${k}`, dateLastActivity: iso(at + k * MIN), badges: { comments: k % 7, attachments: k % 2, checkItems: k % 10 ? 0 : 4, checkItemsChecked: k % 10 ? 0 : 2 }, isTemplate: false });
  const build = () => {
    counter = 0;
    boards = BOARDS.map(([closed, nl, nc, nk, nm, na], b) => {
      const at = T0 - 30 * 1440 * MIN + b * 1440 * MIN;
      const board = { id: idAt(at), name: ['Product roadmap', 'Data team', 'Old launch'][b], desc: '', closed, idOrganization: '60000000000000000000000a', url: `https://trello.com/b/b${b}/board`, shortUrl: `https://trello.com/b/b${b}`, dateLastActivity: iso(T0 + b * MIN), dateClosed: closed ? iso(T0) : null, prefs: { permissionLevel: 'org', background: 'blue' } };
      board.labels = ['green', 'yellow', 'orange', 'red', 'purple', 'blue'].map((color, k) => ({ id: idAt(at + k), idBoard: board.id, name: k ? '' : 'Bug', color }));
      board.lists = Array.from({ length: nl }, (_, k) => ({ id: idAt(at + 10 + k), idBoard: board.id, name: ['To do', 'Doing', 'Review', 'Done', 'Later'][k], closed: k === 4, pos: (k + 1) * 65536, subscribed: false }));
      board.cards = Array.from({ length: nc }, (_, k) => card(b, k + 1, board, board.lists, at + 100 * MIN + k * 30 * MIN));
      board.checklists = Array.from({ length: nk }, (_, k) => ({ id: idAt(at + 200 + k), idBoard: board.id, idCard: board.cards[k].id, name: 'Steps', pos: 16384, checkItems: [{ id: idAt(at + 300 + k), name: 'First', state: 'complete', pos: 1, due: null, idMember: null }, { id: idAt(at + 400 + k), name: 'Second', state: 'incomplete', pos: 2, due: null, idMember: null }] }));
      board.members = Array.from({ length: nm }, (_, k) => ({ id: `5f00000000000000000000${String(b * 10 + k).padStart(2, '0')}`, fullName: `Member ${b * 10 + k}`, username: `member${b * 10 + k}` }));
      board.actions = Array.from({ length: na }, (_, k) => action(board, T0 + (b * 5 + 1) * MIN + k * 10 * MIN, k));
      return board;
    });
  };
  const action = (board, at, k) => {
    const c = board.cards[k % board.cards.length];
    const type = ['createCard', 'updateCard', 'commentCard', 'updateCheckItemStateOnCard'][k % 4];
    return { id: idAt(at), idMemberCreator: board.members[k % board.members.length].id, type, date: iso(at), data: { board: { id: board.id, name: board.name }, card: { id: c.id, name: c.name }, list: { id: c.idList }, ...(type === 'commentCard' ? { text: `Comment ${k}` } : {}) }, memberCreator: { id: board.members[k % board.members.length].id } };
  };
  build();

  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, text: 'invalid key' };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'API_TOKEN_LIMIT_EXCEEDED', message: 'Rate limit exceeded' } };
    if (req.path === '/1/members/me') return { json: fieldsOf(req, { id: '5f0000000000000000000000', fullName: 'Member 0', username: 'member0' }) };
    if (req.path === '/1/members/me/boards') {
      const filter = req.query.get('filter') || 'all';
      return { json: boards.filter((b) => filter === 'all' || (filter === 'open' ? !b.closed : b.closed)).map((b) => fieldsOf(req, b)) };
    }
    const m = /^\/1\/boards\/([0-9a-f]{24})\/(lists|cards\/all|checklists|labels|members|actions)$/.exec(req.path);
    const board = m && boards.find((b) => b.id === m[1]);
    if (!board) return { status: 404, text: 'The requested resource was not found.' };
    if (m[2] === 'cards/all') return { json: board.cards.map((c) => fieldsOf(req, c)) };
    if (m[2] === 'actions') {
      const limit = Number(req.query.get('limit') || 50);
      if (limit > 1000) return { status: 400, text: 'invalid value for limit' };
      const since = req.query.get('since') ? Date.parse(req.query.get('since')) : -Infinity;
      const before = req.query.get('before');
      const rows = board.actions.filter((a) => Date.parse(a.date) > since && (!before || a.id < before)).slice().reverse();
      return { json: rows.slice(0, limit) };
    }
    return { json: board[m[2]].map((x) => fieldsOf(req, x)) };
  };

  return {
    key: KEY,
    token: TOKEN,
    handler,
    reset: build,
    // 3 new actions on the first board, 2 on the second; 2 new cards on the second.
    advance: () => {
      const now = Date.now() - 5 * MIN;
      for (let k = 0; k < 3; k += 1) boards[0].actions.push(action(boards[0], now + k * 1000, 5000 + k));
      for (let k = 0; k < 2; k += 1) boards[1].actions.push(action(boards[1], now + 10000 + k * 1000, 6000 + k));
      for (let k = 0; k < 2; k += 1) boards[1].cards.push(card(1, 31 + k, boards[1], boards[1].lists, now + k * 1000));
    },
    boardIds: () => boards.map((b) => b.id),
  };
};

module.exports = { createTrelloApi };
