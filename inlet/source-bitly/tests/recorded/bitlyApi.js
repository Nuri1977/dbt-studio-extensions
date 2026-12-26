'use strict';
// Recorded Bitly API (v4) for the tests, written by hand in the shape of
// Bitly's API reference (dev.bitly.com/api-reference); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer token on https://api-ssl.bitly.com/v4. Times are like
// 2026-01-01T00:00:00+0000. A group's links answer { links, pagination: { next,
// prev, size, page, total } } and take size and created_after (Unix seconds);
// QR codes page the same way; the other lists come whole. Errors are
// { message, description }; one 429 on the way.

const ORIGIN = 'https://api-ssl.bitly.com';
const TOKEN = 'bl-token-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+0000');

const createBitlyApi = () => {
  let calls = 0;
  const T0 = Math.floor((Date.now() - 20 * 24 * HOUR) / 1000) * 1000;
  const orgs = [{ guid: 'O1', name: 'Acme', is_active: true, tier: 'free', tier_family: 'free', tier_display_name: 'Free', role: 'org-admin', bsds: [], created: iso(T0), modified: iso(T0) }];
  const groups = ['G1', 'G2'].map((guid) => ({ guid, name: `Group ${guid}`, organization_guid: 'O1', is_active: true, role: 'admin', bsds: [], created: iso(T0), modified: iso(T0) }));
  const links = [];
  const addLink = (g, t) => { const k = links.length; links.push({ g, id: `bit.ly/a${k}`, link: `https://bit.ly/a${k}`, long_url: `https://example.com/page/${k}`, title: `Page ${k}`, archived: false, created_at: iso(t), created_by: 'pat', client_id: 'c1', custom_bitlinks: [], tags: ['spring'], deeplinks: [], campaign_ids: [] }); };
  for (let k = 0; k < 120; k += 1) addLink('G1', T0 + k * HOUR);
  for (let k = 0; k < 2; k += 1) addLink('G2', T0 + k * HOUR);
  const qr = { G1: [{ qrcode_id: 'q1', title: 'Flyer', qr_code_type: 'bitlink', archived: false, is_customized: false, serialized_content: 'https://bit.ly/a0', destination: { bitlink_id: 'bit.ly/a0' }, render_customizations: {}, created: iso(T0), modified: iso(T0) }], G2: [] };
  const campaigns = [{ guid: 'C1', name: 'Spring', description: '', group_guid: 'G1', created_by: 'pat', created: iso(T0), modified: iso(T0) }];
  const channels = [{ guid: 'H1', name: 'Newsletter', group_guid: 'G1', created: iso(T0), modified: iso(T0) }];
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 403, json: { message: 'FORBIDDEN', description: 'You are currently forbidden to access this resource.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'RATE_LIMIT_EXCEEDED' } };
    const q = req.query;
    switch (req.path) {
      case '/v4/user': return { json: { login: 'pat', default_group_guid: 'G1' } };
      case '/v4/organizations': return { json: { organizations: orgs } };
      case '/v4/groups': return { json: { groups } };
      case '/v4/campaigns': return { json: { campaigns } };
      case '/v4/channels': return { json: { channels } };
      default: break;
    }
    const m = /^\/v4\/groups\/(G\d)\/(bitlinks|qr-codes)$/.exec(req.path);
    if (!m) return { status: 404, json: { message: 'NOT_FOUND' } };
    const size = Math.min(Number(q.get('size') || 50), 100);
    const page = Number(q.get('page') || 1);
    const after = Number(q.get('created_after') || 0) * 1000;
    const all = m[2] === 'bitlinks' ? links.filter((l) => l.g === m[1] && Date.parse(l.created_at.replace('+0000', 'Z')) > after).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).map(({ g, ...l }) => l) : qr[m[1]];
    const n = new URLSearchParams(q); n.set('page', String(page + 1));
    const next = page * size < all.length ? `${ORIGIN}${req.path}?${n}` : '';
    return { json: { [m[2] === 'bitlinks' ? 'links' : 'qr_codes']: all.slice((page - 1) * size, page * size), pagination: { prev: '', next, size, page, total: all.length } } };
  };
  return { token: TOKEN, handler, advance: () => addLink('G2', Math.floor(Date.now() / 1000) * 1000 - 1000) };
};

module.exports = { createBitlyApi, ORIGIN };
