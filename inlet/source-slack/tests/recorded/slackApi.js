'use strict';
// Recorded Slack Web API for the tests: a workspace with 230 users, seven
// channels (one archived, one private) and their members and messages, in the
// shape of Slack's API reference, served the way the methods answer: HTTP 200
// with ok true or ok false and an error, cursor paging through
// response_metadata.next_cursor (limit at most 1000), conversations.history
// newest first with oldest and inclusive, a bot token, and one 429 with
// Retry-After. Not captured from a real workspace.

const TOKEN = 'recorded-slack-bot-token';
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;
const HOUR = 3600;
const tsOf = (sec, k = 0) => `${Math.floor(sec)}.${String(100 + k).padStart(6, '0')}`;

const CHANNELS = [
  // id, name, private, archived, bot is a member, messages
  ['C0100000001', 'general', false, false, true, 450],
  ['C0100000002', 'data', false, false, true, 120],
  ['C0100000003', 'random', false, false, true, 30],
  ['C0100000004', 'design', false, false, false, 25],
  ['C0100000005', 'sales', false, false, false, 10],
  ['C0100000006', 'old-project', false, true, false, 5],
  ['G0100000007', 'leadership', true, false, true, 12],
];

const createSlackApi = () => {
  let messages;
  let users;
  let calls = 0;
  const message = (c, k, sec) => {
    const user = `U${String(1000 + (k % 40)).padStart(10, '0')}`;
    const m = { type: 'message', user, text: `Message ${k} in ${CHANNELS[c][1]}`, ts: tsOf(sec, k % 900) };
    if (k % 50 === 0) Object.assign(m, { thread_ts: m.ts, reply_count: 3, reply_users_count: 2, latest_reply: tsOf(sec + 600), reply_users: [user] });
    if (k % 17 === 0) m.reactions = [{ name: 'thumbsup', users: [user], count: 1 }];
    if (k % 33 === 0) m.edited = { user, ts: tsOf(sec + 120) };
    if (k % 41 === 0) m.files = [{ id: `F0${c}${k}`, name: 'chart.png', mimetype: 'image/png' }];
    if (k % 97 === 0) Object.assign(m, { subtype: 'bot_message', bot_id: 'B0100000001', user: undefined });
    return m;
  };
  const build = () => {
    users = Array.from({ length: 230 }, (_, k) => ({ id: `U${String(1000 + k).padStart(10, '0')}`, team_id: 'T0100000001', name: `user${k}`, real_name: `User ${k}`, deleted: k % 50 === 49, is_admin: k < 3, is_owner: k === 0, is_bot: k % 60 === 59, tz: 'Europe/Skopje', updated: T0 + k * HOUR, profile: { display_name: k % 3 ? `u${k}` : '', email: k % 60 === 59 ? undefined : `user${k}@example.com`, title: k % 4 ? '' : 'Analyst' } }));
    // Oldest first here; served newest first.
    messages = CHANNELS.map(([, , , , , n], c) => Array.from({ length: n }, (_, k) => message(c, k + 1, T0 + c * 7 * HOUR + (k + 1) * HOUR)));
  };
  build();
  const channel = ([id, name, isPrivate, archived, member], c) => ({ id, name, is_channel: !isPrivate, is_group: false, is_im: false, is_private: isPrivate, is_archived: archived, is_general: name === 'general', is_member: member, num_members: 10 + c, creator: 'U0000001000', created: T0 - 86400 * (10 - c), updated: (T0 + c * HOUR) * 1000, topic: { value: c ? '' : 'Company news', creator: '', last_set: 0 }, purpose: { value: `About ${name}`, creator: '', last_set: 0 } });
  const membersOf = (c) => Array.from({ length: 10 + c }, (_, k) => users[(c * 13 + k) % users.length].id);

  // Cursor paging as Slack does it: an opaque cursor, '' on the last page.
  const page = (req, rows, key, extra = {}) => {
    const limit = Math.min(Number(req.query.get('limit') || 100), 1000);
    const from = req.query.get('cursor') ? Number(Buffer.from(req.query.get('cursor'), 'base64').toString().split(':')[1]) : 0;
    const more = from + limit < rows.length;
    return { json: { ok: true, [key]: rows.slice(from, from + limit), ...extra(more), response_metadata: { next_cursor: more ? Buffer.from(`next:${from + limit}`).toString('base64') : '' } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { json: { ok: false, error: 'invalid_auth' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { ok: false, error: 'ratelimited' } };
    const method = req.path.replace(/^\/api\//, '');
    if (method === 'auth.test') return { json: { ok: true, url: 'https://rosetta-sample.slack.com/', team: 'Rosetta sample', user: 'inlet', team_id: 'T0100000001', user_id: 'U0100000999', bot_id: 'B0100000002', is_enterprise_install: false } };
    if (method === 'users.list') return page(req, users, 'members', () => ({ cache_ts: T0 }));
    if (method === 'conversations.list') {
      const types = (req.query.get('types') || 'public_channel').split(',');
      const list = CHANNELS.map(channel).filter((ch) => types.includes(ch.is_private ? 'private_channel' : 'public_channel') && (req.query.get('exclude_archived') !== 'true' || !ch.is_archived));
      return page(req, list, 'channels', () => ({}));
    }
    const c = CHANNELS.findIndex(([id]) => id === req.query.get('channel'));
    if (method === 'conversations.members') return c < 0 ? { json: { ok: false, error: 'channel_not_found' } } : page(req, membersOf(c), 'members', () => ({}));
    if (method === 'conversations.history') {
      if (c < 0) return { json: { ok: false, error: 'channel_not_found' } };
      if (!CHANNELS[c][4]) return { json: { ok: false, error: 'not_in_channel' } };
      const oldest = req.query.get('oldest') ? Number(req.query.get('oldest')) : 0;
      const inclusive = req.query.get('inclusive') === 'true' || req.query.get('inclusive') === '1';
      const rows = messages[c].filter((m) => (inclusive ? Number(m.ts) >= oldest : Number(m.ts) > oldest)).slice().reverse();
      return page(req, rows, 'messages', (more) => ({ has_more: more, pin_count: 0 }));
    }
    return { json: { ok: false, error: 'unknown_method' } };
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // 5 new messages in #general, 2 in #data; one more user.
    advance: () => {
      const now = Date.now() / 1000 - 300;
      for (let k = 1; k <= 5; k += 1) messages[0].push(message(0, 450 + k, now + k));
      for (let k = 1; k <= 2; k += 1) messages[1].push(message(1, 120 + k, now + 10 + k));
      users.push({ id: 'U0000009999', team_id: 'T0100000001', name: 'newcomer', real_name: 'New Comer', deleted: false, is_admin: false, is_owner: false, is_bot: false, tz: 'Europe/Skopje', updated: Math.floor(now), profile: { display_name: 'new', email: 'new@example.com', title: '' } });
    },
  };
};

module.exports = { createSlackApi, TOKEN, CHANNELS };
