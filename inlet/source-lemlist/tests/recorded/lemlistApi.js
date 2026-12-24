'use strict';
// Recorded lemlist API for the tests, written by hand from lemlist's own API
// reference (developer.lemlist.com), in the shape it documents. NOT captured
// from a real team: every record here is sample data made up for the tests.
//
// https://api.lemlist.com/api, signed in with HTTP basic, an empty user name
// and the API key as the password; a wrong key is a 401. GET /team is the
// team. GET /campaigns?version=v2 answers { campaigns, pagination };
// GET /activities (newest first, filter campaignId) and GET /unsubscribes are
// plain lists; all take limit (at most 100) and offset. One 429 on the way.

const ORIGIN = 'https://api.lemlist.com';
const KEY = 'recordedlemlistkey00000000000001';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();
const TYPES = ['emailsSent', 'emailsOpened', 'emailsClicked', 'emailsReplied', 'emailsBounced'];

const createLemlistApi = () => {
  let data;
  let calls = 0;
  const campaign = (k) => ({ _id: `cam_${String(k).padStart(17, 'A')}`, name: `Outbound ${k}`, status: ['running', 'paused', 'draft', 'ended'][k % 4], labels: k % 2 ? ['q1'] : [], createdBy: 'usr_owner00000000001', createdAt: iso(T0 - (60 - k) * DAY), teamId: 'tea_team000000000001' });
  // Activity k: one every 30 minutes from 5 days before the start date, so
  // 240 of 1,000 are older than 2025-01-01.
  const activity = (k, at = T0 - 5 * DAY + k * 30 * MINUTE) => ({
    _id: `act_${String(k).padStart(17, '0')}`,
    type: TYPES[k % 5],
    campaignId: campaign(k % 7)._id,
    campaignName: `Outbound ${k % 7}`,
    leadId: `lea_${String(k % 300).padStart(17, '0')}`,
    leadEmail: `lead${k % 300}@example.com`,
    leadFirstName: `Lead${k % 300}`,
    leadLastName: 'Example',
    sequenceStep: k % 4,
    isFirst: k % 4 === 0,
    url: k % 5 === 2 ? 'https://shop.example.com/pricing' : undefined,
    createdAt: iso(at),
  });
  const build = () => {
    data = {
      campaigns: Array.from({ length: 7 }, (_, k) => campaign(k)),
      activities: Array.from({ length: 1000 }, (_, k) => activity(k)),
      unsubscribes: Array.from({ length: 30 }, (_, k) => ({ _id: `uns_${String(k).padStart(17, '0')}`, email: `gone${k}@example.com`, source: k % 3 ? 'lead' : 'api', createdAt: iso(T0 - k * DAY) })),
    };
  };
  build();

  const window = (req, rows) => {
    const limit = Number(req.query.get('limit') ?? 100);
    const offset = Number(req.query.get('offset') ?? 0);
    if (!(limit >= 1 && limit <= 100) || !(offset >= 0)) return null;
    return rows.slice(offset, offset + limit);
  };

  const handler = (req) => {
    const want = `Basic ${Buffer.from(`:${KEY}`).toString('base64')}`;
    if (req.headers.authorization !== want) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const p = req.path.replace(/\/+$/, '');
    if (p === '/api/team') return { json: { _id: 'tea_team000000000001', name: 'Acme Sales', userIds: ['usr_owner00000000001'], createdAt: iso(T0 - 400 * DAY) } };
    let rows;
    if (p === '/api/campaigns') rows = data.campaigns;
    else if (p === '/api/activities') {
      rows = data.activities.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      if (req.query.get('campaignId')) rows = rows.filter((a) => a.campaignId === req.query.get('campaignId'));
    } else if (p === '/api/unsubscribes') rows = data.unsubscribes;
    else return { status: 404, json: { message: 'Not found' } };
    const page = window(req, rows);
    if (!page) return { status: 400, json: { message: 'limit must be 1 to 100' } };
    if (p === '/api/campaigns' && req.query.get('version') === 'v2') {
      const limit = Number(req.query.get('limit') ?? 100);
      return { json: { campaigns: page, pagination: { totalRecords: rows.length, currentPage: Math.floor(Number(req.query.get('offset') ?? 0) / limit) + 1, totalPage: Math.ceil(rows.length / limit) } } };
    }
    return { json: page };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    campaignId: campaign(0)._id,
    handler,
    data: () => data,
    // Six new activities, a new campaign and a new unsubscribe.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 6; k += 1) data.activities.push(activity(1000 + k, now - (6 - k) * MINUTE));
      data.campaigns.push(campaign(7));
      data.unsubscribes.push({ _id: 'uns_new0000000000001', email: 'gone-new@example.com', source: 'lead', createdAt: iso(now) });
    },
  };
};

module.exports = { createLemlistApi, ORIGIN };
