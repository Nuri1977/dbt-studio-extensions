'use strict';
// Recorded Pendo API (v1) for the tests, written by hand in the shape of
// Pendo's own API reference (engageapi.pendo.io and its aggregation guide);
// NOT captured from a real subscription.
//
// - https://app.pendo.io/api/v1, signed in with the x-pendo-integration-key
//   header; a missing or wrong key gets 403 with a plain text reason.
// - GET /page, /feature, /guide and /tracktype answer a JSON list of every
//   item; times are milliseconds since 1970.
// - POST /aggregation takes { response: { mimeType }, request: { pipeline } }
//   and answers { results: [...] }. Sources used here: visitors and accounts
//   (each with its metadata groups: auto, agent, custom), events (one row per
//   visitor, account, app and day, with numEvents and numMinutes) and
//   guideEvents (one row per guide event, with browserTime), the last two
//   with a timeSeries { period: 'dayRange', first: <ms>, count: <days> }.
//   A bad pipeline gets 400 with a plain text reason.
// - One 429 on the way.
// Days are UTC midnights here; a real subscription counts days in its own
// time zone.

const ORIGIN = 'https://app.pendo.io';
const KEY = 'sample-integration-key-for-tests';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const createPendoApi = () => {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const D0 = today - 45 * DAY; // the first day with activity; the last is yesterday
  let calls = 0;
  const user = (k) => ({ id: `user${k}`, username: `pm${k}@example.com`, first: `Pm${k}`, last: 'Owner', role: 8 });
  const item = (kind, prefix, k, extra) => ({ id: `${prefix}${String(k).padStart(4, '0')}`, name: `${kind} ${k}`, kind, appId: -323232, createdByUser: user(k % 3), lastUpdatedByUser: user((k + 1) % 3), createdAt: D0 - (100 - k) * DAY, lastUpdatedAt: D0 + k * HOUR, group: { id: `grp${k % 4}` }, ...extra });
  const data = {
    pages: Array.from({ length: 40 }, (_, k) => item('Page', 'pg', k, { rules: [{ rule: `//*/app/section${k}`, designerHint: `https://app.example.com/section${k}` }] })),
    features: Array.from({ length: 60 }, (_, k) => item('Feature', 'ft', k, { pageId: `pg${String(k % 40).padStart(4, '0')}`, elementPathRules: [`#button-${k}`] })),
    guides: Array.from({ length: 12 }, (_, k) => item('Guide', 'gd', k, { state: ['public', 'draft', 'disabled', 'staged'][k % 4], launchMethod: k % 2 ? 'auto' : 'badge', isMultiStep: k % 3 === 0, steps: Array.from({ length: 1 + (k % 3) }, (_, s) => ({ id: `st${k}_${s}`, type: 'lightbox', name: `Step ${s}` })), audience: [{ source: { visitors: null } }], publishedAt: k % 4 === 0 ? D0 : 0 })),
    trackTypes: Array.from({ length: 5 }, (_, k) => item('TrackType', 'tt', k, { trackTypeName: `Signed Up ${k}` })),
    visitors: Array.from({ length: 300 }, (_, k) => ({ visitorId: `visitor-${k}`, metadata: { auto: { id: `visitor-${k}`, accountid: `account-${k % 80}`, firstvisit: D0 - k * HOUR, lastvisit: today - (k % 40) * HOUR, lastupdated: today - (k % 40) * HOUR, lastbrowsername: 'Chrome', lastoperatingsystem: k % 2 ? 'Mac OS X' : 'Windows' }, agent: { email: `v${k}@example.com`, role: k % 5 ? 'user' : 'admin' }, custom: k % 3 ? {} : { plan: 'pro' } } })),
    accounts: Array.from({ length: 80 }, (_, k) => ({ accountId: `account-${k}`, metadata: { auto: { id: `account-${k}`, firstvisit: D0 - k * DAY, lastvisit: today - k * HOUR, lastupdated: today - k * HOUR }, agent: { name: `Company ${k}`, mrr: 100 * k }, custom: {} } })),
    // 20 visitors active every day, and 6 guide events a day.
    activity: [],
    guideEvents: [],
  };
  const act = (v, day, n) => ({ visitorId: `visitor-${v}`, accountId: v % 5 === 4 ? null : `account-${v % 80}`, appId: -323232, day, numEvents: n, numMinutes: Math.ceil(n / 4), server: 'app.example.com', remoteIp: `10.0.0.${v}`, userAgent: 'Mozilla/5.0', lastTime: day + 15 * HOUR + v * 60000 });
  const guideEvent = (i, j, at) => ({ type: ['guideSeen', 'guideAdvanced', 'guideDismissed'][j % 3], guideId: `gd${String(j % 12).padStart(4, '0')}`, guideStepId: j % 4 === 3 ? null : `st${j % 12}_0`, visitorId: `visitor-${(i * 6 + j) % 300}`, accountId: `account-${(i * 6 + j) % 80}`, browserTime: at, appId: -323232, url: 'https://app.example.com/home', uiElementType: j % 3 === 1 ? 'BUTTON' : null, uiElementText: j % 3 === 1 ? 'Next' : null, remoteIp: '10.0.1.1', server: 'app.example.com' });
  for (let i = 0; i < 45; i += 1) {
    const day = D0 + i * DAY;
    for (let v = 0; v < 20; v += 1) data.activity.push(act(v, day, 10 + ((i + v) % 30)));
    for (let j = 0; j < 6; j += 1) data.guideEvents.push(guideEvent(i, j, day + (j + 1) * HOUR + 123));
  }

  const text = (status, body) => ({ status, text: body });
  const inRange = (t, ts) => t >= ts.first && t < ts.first + ts.count * DAY;

  const aggregation = (req) => {
    const pipeline = req.body && req.body.request && req.body.request.pipeline;
    if (!Array.isArray(pipeline) || !pipeline[0] || !pipeline[0].source) return text(400, 'request.pipeline must start with a source');
    const source = pipeline[0].source;
    if ('visitors' in source) return { json: { startTime: Date.now(), results: data.visitors } };
    if ('accounts' in source) return { json: { startTime: Date.now(), results: data.accounts } };
    const ts = source.timeSeries;
    if (!ts || ts.period !== 'dayRange' || typeof ts.first !== 'number' || !Number.isInteger(ts.count) || ts.count < 1) return text(400, 'timeSeries needs period dayRange, first (milliseconds) and count (days)');
    if ('events' in source) return { json: { startTime: Date.now(), results: data.activity.filter((r) => inRange(r.day, ts)) } };
    if ('guideEvents' in source) return { json: { startTime: Date.now(), results: data.guideEvents.filter((r) => inRange(r.browserTime, ts)) } };
    return text(400, `unknown source ${Object.keys(source).join(',')}`);
  };

  const handler = (req) => {
    if (req.headers['x-pendo-integration-key'] !== KEY) return text(403, 'Forbidden: invalid integration key');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, text: 'Too Many Requests' };
    const p = req.path.replace(/^\/api\/v1/, '');
    if (req.method === 'POST' && p === '/aggregation') return aggregation(req);
    if (req.method !== 'GET') return text(405, 'Method Not Allowed');
    const lists = { '/page': 'pages', '/feature': 'features', '/guide': 'guides', '/tracktype': 'trackTypes' };
    if (lists[p]) return { json: data[lists[p]] };
    return text(404, 'Not Found');
  };

  return {
    key: KEY,
    handler,
    firstDay: new Date(D0).toISOString().slice(0, 10),
    // Today: 21 visitors active (one new) and 4 guide events; yesterday,
    // visitor 0 did more; a new visitor and a new guide.
    advance: () => {
      for (let v = 0; v < 21; v += 1) data.activity.push(act(v, today, 3 + v));
      data.activity.find((r) => r.visitorId === 'visitor-0' && r.day === today - DAY).numEvents += 100;
      for (let j = 0; j < 4; j += 1) data.guideEvents.push(guideEvent(45, j, Math.min(Date.now() - 60000, today + (j + 1) * 60000)));
      data.visitors.push({ visitorId: 'visitor-300', metadata: { auto: { id: 'visitor-300', firstvisit: today, lastvisit: today, lastupdated: today }, agent: {}, custom: {} } });
      data.guides.push(item('Guide', 'gd', 12, { state: 'draft', launchMethod: 'auto', isMultiStep: false, steps: [], audience: [], publishedAt: 0 }));
    },
  };
};

module.exports = { createPendoApi, ORIGIN };
