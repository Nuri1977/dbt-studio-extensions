'use strict';
// Recorded Chameleon REST API (v3) for the tests, written by hand in the shape
// of Chameleon's developer docs (developers.chameleon.io); NOT captured from a
// real account. Every name in it is made up.
//
// X-Account-Secret header. Lists answer { <kind>: [...], cursor: { limit,
// before } }, newest first, and take limit and before (the id to read older
// than). Errors are { messages: [...] }; one 429.

const ORIGIN = 'https://api.chameleon.io';
const SECRET = 'chameleon_recorded_secret';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createChameleonApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const id = (k) => `5f${String(k).padStart(6, '0')}`;
  const item = (k) => ({ id: id(k), name: `Item ${k}`, published_at: k % 3 ? iso(T0 + k * HOUR) : null, segment_id: k % 2 ? 'seg-1' : null, tag_ids: [], created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR + 60000) });
  const tours = [];
  const addTour = (k) => tours.unshift({ ...item(k), position: k, style: 'auto', rate_unique: 0.25, stats: { started_count: 10 + k, completed_count: k } });
  for (let k = 0; k < 130; k += 1) addTour(k);
  const surveys = [1, 2, 3, 4].map((k) => ({ ...item(500 + k), position: k, rate_unique: 0.1, stats: { started_count: 3 } }));
  const launchers = [{ ...item(900), style: 'icon', items: [{ kind: 'tour', id: id(1) }] }];
  const segments = [{ id: 'seg-1', name: 'Admins', items: [{ kind: 'property', prop: 'role', op: 'eq', value: 'admin' }], created_at: iso(T0), updated_at: iso(T0) }];
  const handler = (req) => {
    if (req.headers['x-account-secret'] !== SECRET) return { status: 401, json: { messages: ['Unauthorized: bad account secret'] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { messages: ['Rate limited'] } };
    const m = /^\/v3\/edit\/(tours|surveys|launchers|segments)$/.exec(req.path);
    if (!m) return { status: 404, json: { messages: ['Not found'] } };
    const rows = { tours, surveys, launchers, segments }[m[1]];
    const limit = Math.min(Number(req.query.get('limit') || 50), 500);
    const before = req.query.get('before');
    const at = before ? rows.findIndex((r) => r.id === before) + 1 : 0;
    const page = rows.slice(at, at + limit);
    return { json: { [m[1]]: page, cursor: { limit, before: page.length ? page[page.length - 1].id : null } } };
  };
  return { secret: SECRET, handler, advance: () => addTour(130) };
};

module.exports = { createChameleonApi, ORIGIN };
