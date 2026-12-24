'use strict';
// Recorded Campaign Monitor API (v3.3) for the tests, written by hand from
// Campaign Monitor's own API reference, in the shape it documents; NOT
// captured from a real account.
//
// https://api.createsend.com/api/v3.3, signed in with HTTP Basic: the API key
// as the username and any password. GET /clients.json lists { ClientID, Name };
// GET /clients/{id}.json gives { ApiKey, BasicDetails, BillingDetails }.
// Lists, segments and templates of a client come whole as arrays. Sent
// campaigns, subscribers, the suppression list and a campaign's opens, clicks
// and bounces are paged: page (from 1) and pagesize (up to 1000), answered as
// { Results, ResultsOrderedBy, OrderDirection, PageNumber, PageSize,
// RecordsOnThisPage, TotalNumberOfRecords, NumberOfPages }. Sent campaigns take
// sentFromDate (YYYY-MM-DD) and come newest first unless orderdirection=asc;
// subscribers take date (YYYY-MM-DD: active ones after that day, the others on
// or after it); campaign reports take date (YYYY-MM-DD HH:MM, on or after).
// Times are written "YYYY-MM-DD HH:MM:SS" with no zone (the client's time
// zone). Errors as { Code, Message }; one 429 on the way.

const ORIGIN = 'https://api.createsend.com';
const API_KEY = 'sample-campaign-monitor-key-for-tests';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// "2025-01-01 10:00:00", as Campaign Monitor writes times.
const cm = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const fail = (status, code, message) => ({ status, json: { Code: code, Message: message } });
const hex = (prefix, k) => `${prefix}${String(k).padStart(32 - prefix.length, '0')}`;

const CLIENTS = [
  { id: hex('a1', 1), name: 'Rosetta Agency Client', country: 'North Macedonia', tz: '(GMT+01:00) Belgrade, Bratislava, Budapest, Ljubljana, Prague' },
  { id: hex('b2', 2), name: 'Second Client', country: 'Australia', tz: '(GMT+10:00) Canberra, Melbourne, Sydney' },
];

const createCampaignMonitorApi = () => {
  let data;
  let calls = 0;

  const subscriber = (listId, k, at, state) => ({
    EmailAddress: `s${k}@${listId.slice(0, 4)}.example.com`,
    Name: `Subscriber ${k}`,
    ...(k % 4 === 0 ? { MobileNumber: `+3897000${String(k).padStart(4, '0')}` } : {}),
    ListJoinedDate: cm(at - (k % 3) * DAY),
    Date: cm(at),
    State: state,
    CustomFields: k % 2 ? [{ Key: 'Plan', Value: ['Free', 'Pro', 'Team'][k % 3] }, { Key: 'Seats', Value: String(k % 50) }] : [],
    ReadsEmailWith: ['Gmail', 'Outlook', 'Apple Mail', ''][k % 4],
    ConsentToTrack: ['Yes', 'No', 'Unchanged'][k % 3],
    ConsentToSendSms: k % 4 === 0 ? 'Yes' : 'Unchanged',
  });

  const campaign = (client, k, sentAt) => ({
    FromName: client.name,
    FromEmail: `news@${client.id.slice(0, 4)}.example.com`,
    ReplyTo: `reply@${client.id.slice(0, 4)}.example.com`,
    WebVersionURL: `https://createsend.com/t/r-${client.id.slice(0, 2)}${k}`,
    WebVersionTextURL: `https://createsend.com/t/r-${client.id.slice(0, 2)}${k}/t`,
    CampaignID: hex(`c${client.id.slice(0, 2)}`, k),
    Subject: `Newsletter ${k}`,
    Name: `${client.name} newsletter ${k}`,
    SentDate: cm(sentAt),
    TotalRecipients: 1000 + k * 7,
    Tags: k % 3 ? ['newsletter'] : ['newsletter', 'promo'],
  });

  const opensOf = (camp, listId, n, from) =>
    Array.from({ length: n }, (_, i) => ({
      EmailAddress: `s${i}@${listId.slice(0, 4)}.example.com`,
      ListID: listId,
      Date: cm(from + i * 10 * MIN),
      IPAddress: `192.0.2.${i % 250}`,
      Latitude: 41.9981,
      Longitude: 21.4254,
      City: 'Skopje',
      Region: 'Skopje',
      CountryCode: 'MK',
      CountryName: 'North Macedonia',
    }));

  const build = () => {
    const lists = [
      { ListID: hex('l1', 1), Name: 'Customers', client: CLIENTS[0].id },
      { ListID: hex('l2', 2), Name: 'Trial users', client: CLIENTS[0].id },
      { ListID: hex('l3', 3), Name: 'Australia news', client: CLIENTS[1].id },
    ];
    // Active subscribers: 2,300 in the first list, one every 20 minutes from
    // ten days before 2025 (720 joined before 2025); 150 and 80 in the others.
    const active = {
      [lists[0].ListID]: Array.from({ length: 2300 }, (_, k) => subscriber(lists[0].ListID, k, T0 - 10 * DAY + k * 20 * MIN + 30 * 1000, 'Active')),
      [lists[1].ListID]: Array.from({ length: 150 }, (_, k) => subscriber(lists[1].ListID, k, T0 + k * 6 * HOUR + 15 * MIN, 'Active')),
      [lists[2].ListID]: Array.from({ length: 80 }, (_, k) => subscriber(lists[2].ListID, k, T0 - 5 * DAY + k * 9 * HOUR, 'Active')),
    };
    const unsubscribed = {
      [lists[0].ListID]: Array.from({ length: 40 }, (_, k) => subscriber(lists[0].ListID, 5000 + k, T0 - 4 * DAY + k * DAY, 'Unsubscribed')),
      [lists[1].ListID]: Array.from({ length: 10 }, (_, k) => subscriber(lists[1].ListID, 5000 + k, T0 + k * 3 * DAY, 'Unsubscribed')),
      [lists[2].ListID]: Array.from({ length: 5 }, (_, k) => subscriber(lists[2].ListID, 5000 + k, T0 + k * 10 * DAY, 'Unsubscribed')),
    };
    // Sent campaigns: 30 for the first client, one every 3 days from 15 days
    // before 2025 (5 sent before 2025); 10 for the second, one a week from
    // Jan 2 2025.
    const campaigns = {
      [CLIENTS[0].id]: Array.from({ length: 30 }, (_, k) => campaign(CLIENTS[0], k, T0 - 15 * DAY + k * 3 * DAY + 9 * HOUR)),
      [CLIENTS[1].id]: Array.from({ length: 10 }, (_, k) => campaign(CLIENTS[1], k, T0 + DAY + k * 7 * DAY + 8 * HOUR)),
    };
    const reports = {};
    for (const [clientId, list] of Object.entries(campaigns)) {
      const listId = clientId === CLIENTS[0].id ? lists[0].ListID : lists[2].ListID;
      list.forEach((c, k) => {
        const sent = Date.parse(`${c.SentDate.replace(' ', 'T')}Z`);
        // The first client's campaign 10 was opened 1,100 times (two pages).
        const nOpens = clientId === CLIENTS[0].id && k === 10 ? 1100 : 20 + (k % 7) * 5;
        reports[c.CampaignID] = {
          opens: opensOf(c, listId, nOpens, sent + HOUR),
          clicks: Array.from({ length: (k % 4) * 3 }, (_, i) => ({ ...opensOf(c, listId, 1, sent + 2 * HOUR + i * 7 * MIN)[0], EmailAddress: `s${i}@${listId.slice(0, 4)}.example.com`, URL: `https://example.com/offer/${i % 3}` })),
          bounces: Array.from({ length: k % 3 }, (_, i) => ({ EmailAddress: `gone${i}@${listId.slice(0, 4)}.example.com`, ListID: listId, BounceType: i ? 'Soft' : 'Hard', Date: cm(sent + 5 * MIN + i * MIN), Reason: i ? 'Mailbox full' : 'Bounce - But No Email Address Returned ' })),
        };
      });
    }
    const suppression = {
      [CLIENTS[0].id]: Array.from({ length: 25 }, (_, k) => ({ SuppressionReason: k % 2 ? 'Unsubscribed' : 'Bounced', EmailAddress: `blocked${String(k).padStart(2, '0')}@example.com`, Date: cm(T0 - 30 * DAY + k * DAY), State: 'Suppressed' })),
      [CLIENTS[1].id]: Array.from({ length: 3 }, (_, k) => ({ SuppressionReason: 'Manually added', EmailAddress: `nope${k}@example.com`, Date: cm(T0 + k * DAY), State: 'Suppressed' })),
    };
    const segments = [
      { ListID: lists[0].ListID, SegmentID: hex('s1', 1), Title: 'Pro plan' },
      { ListID: lists[0].ListID, SegmentID: hex('s1', 2), Title: 'Opened last month' },
      { ListID: lists[2].ListID, SegmentID: hex('s3', 3), Title: 'Sydney' },
    ];
    const templates = {
      [CLIENTS[0].id]: Array.from({ length: 3 }, (_, k) => ({ TemplateID: hex('t1', k), Name: `Template ${k}`, PreviewURL: `https://createsend.com/templates/preview/${k}`, ScreenshotURL: `https://createsend.com/ts/${k}.jpg` })),
      [CLIENTS[1].id]: [{ TemplateID: hex('t2', 9), Name: 'Plain', PreviewURL: 'https://createsend.com/templates/preview/9', ScreenshotURL: 'https://createsend.com/ts/9.jpg' }],
    };
    data = { lists, active, unsubscribed, campaigns, reports, suppression, segments, templates };
  };
  build();

  const paged = (req, rows, orderedBy, { min = 10 } = {}) => {
    const page = req.query.has('page') ? Number(req.query.get('page')) : 1;
    const size = req.query.has('pagesize') ? Number(req.query.get('pagesize')) : 1000;
    if (!Number.isInteger(page) || page < 1) return fail(400, 250, 'Invalid page number');
    if (!Number.isInteger(size) || size < min || size > 1000) return fail(400, 250, `Page size must be between ${min} and 1000`);
    const results = rows.slice((page - 1) * size, page * size);
    return {
      json: {
        Results: results,
        ResultsOrderedBy: orderedBy,
        OrderDirection: (req.query.get('orderdirection') || 'asc').toLowerCase(),
        PageNumber: page,
        PageSize: size,
        RecordsOnThisPage: results.length,
        TotalNumberOfRecords: rows.length,
        NumberOfPages: Math.max(1, Math.ceil(rows.length / size)),
      },
    };
  };

  const timeOf = (s) => Date.parse(`${s.replace(' ', 'T')}Z`);
  const byDate = (rows, desc) => rows.slice().sort((a, b) => (timeOf(a.Date) - timeOf(b.Date)) * (desc ? -1 : 1) || (a.EmailAddress < b.EmailAddress ? -1 : 1));

  // A date parameter: YYYY-MM-DD, or YYYY-MM-DD HH:MM where it may be.
  const dateParam = (req, withTime) => {
    const raw = req.query.get('date');
    if (raw === null || raw === '') return { t: null };
    const ok = withTime ? /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(raw) : /^\d{4}-\d{2}-\d{2}$/.test(raw);
    if (!ok) return { error: fail(400, 250, `Invalid date: ${raw}`) };
    return { t: Date.parse(`${raw.replace(' ', 'T')}${raw.length > 10 ? ':00' : 'T00:00:00'}Z`) };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${API_KEY}:x`).toString('base64')}`) return fail(401, 100, 'Invalid API Key');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { Code: 429, Message: 'Rate limit exceeded' } };
    if (req.method !== 'GET') return fail(405, 405, 'Method not allowed');
    const p = req.path.replace(/^\/api\/v3\.3/, '');
    let m;
    if (p === '/clients.json') return { json: CLIENTS.map((c) => ({ ClientID: c.id, Name: c.name })) };
    if ((m = /^\/clients\/([^/]+)\.json$/.exec(p))) {
      const c = CLIENTS.find((x) => x.id === m[1]);
      if (!c) return fail(400, 102, 'Invalid ClientID');
      return {
        json: {
          ApiKey: 'sample-client-key-not-to-be-kept',
          BasicDetails: { ClientID: c.id, CompanyName: c.name, Country: c.country, TimeZone: c.tz, PrimaryContactName: 'Ana Admin', PrimaryContactEmail: `ana@${c.id.slice(0, 4)}.example.com` },
          BillingDetails: { CanPurchaseCredits: false, ClientPays: true, Currency: 'USD' },
        },
      };
    }
    if ((m = /^\/clients\/([^/]+)\/(lists|segments|templates|campaigns|suppressionlist)\.json$/.exec(p))) {
      const [, id, what] = m;
      if (!CLIENTS.some((x) => x.id === id)) return fail(400, 102, 'Invalid ClientID');
      if (what === 'lists') return { json: data.lists.filter((l) => l.client === id).map(({ ListID, Name }) => ({ ListID, Name })) };
      if (what === 'segments') return { json: data.segments.filter((s) => data.lists.some((l) => l.client === id && l.ListID === s.ListID)) };
      if (what === 'templates') return { json: data.templates[id] };
      if (what === 'suppressionlist') {
        const field = req.query.get('orderfield') || 'email';
        if (!['email', 'date'].includes(field)) return fail(400, 250, 'Invalid order field');
        const rows = field === 'date' ? byDate(data.suppression[id]) : data.suppression[id].slice().sort((a, b) => (a.EmailAddress < b.EmailAddress ? -1 : 1));
        return paged(req, rows, field === 'date' ? 'Date' : 'Email');
      }
      const from = req.query.get('sentFromDate');
      if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) return fail(400, 250, 'Invalid sentFromDate');
      let rows = data.campaigns[id].filter((c) => !from || timeOf(c.SentDate) >= Date.parse(`${from}T00:00:00Z`));
      rows = rows.sort((a, b) => timeOf(b.SentDate) - timeOf(a.SentDate));
      if ((req.query.get('orderdirection') || 'desc').toLowerCase() === 'asc') rows.reverse();
      return paged(req, rows, 'SentDate', { min: 1 });
    }
    if ((m = /^\/lists\/([^/]+)\/(active|unsubscribed)\.json$/.exec(p))) {
      const [, id, what] = m;
      if (!data.lists.some((l) => l.ListID === id)) return fail(400, 101, 'Invalid ListID');
      const d = dateParam(req, false);
      if (d.error) return d.error;
      // Active subscribers: after the day; the others: on or after it.
      const from = d.t === null ? null : what === 'active' ? d.t + DAY : d.t;
      const rows = data[what][id].filter((s) => from === null || timeOf(s.Date) >= from);
      if ((req.query.get('orderfield') || 'date') !== 'date') return fail(400, 250, 'Only date order is recorded');
      const desc = (req.query.get('orderdirection') || 'asc').toLowerCase() === 'desc';
      return paged(req, byDate(rows, desc).map((s) => (req.query.get('includetrackingpreference') === 'true' ? s : (({ ConsentToTrack, ...rest }) => rest)(s))), 'Date');
    }
    if ((m = /^\/campaigns\/([^/]+)\/(summary|opens|clicks|bounces)\.json$/.exec(p))) {
      const [, id, what] = m;
      const r = data.reports[id];
      if (!r) return fail(400, 301, 'Invalid CampaignID');
      if (what === 'summary') {
        const camp = Object.values(data.campaigns).flat().find((c) => c.CampaignID === id);
        return {
          json: {
            Recipients: camp.TotalRecipients,
            TotalOpened: r.opens.length,
            Clicks: r.clicks.length,
            Unsubscribed: 1,
            Bounced: r.bounces.length,
            UniqueOpened: new Set(r.opens.map((o) => o.EmailAddress)).size,
            SpamComplaints: 0,
            WebVersionURL: camp.WebVersionURL,
            WebVersionTextURL: camp.WebVersionTextURL,
            WorldviewURL: `https://createsend.com/reports/wv/r/${id}`,
            Forwards: 2,
            Likes: 0,
            Mentions: 0,
          },
        };
      }
      const d = dateParam(req, true);
      if (d.error) return d.error;
      const field = req.query.get('orderfield') || 'email';
      if (!['email', 'list', 'date'].includes(field)) return fail(400, 250, 'Invalid order field');
      const rows = r[what].filter((x) => d.t === null || timeOf(x.Date) >= d.t);
      const desc = (req.query.get('orderdirection') || 'asc').toLowerCase() === 'desc';
      return paged(req, field === 'date' ? byDate(rows, desc) : rows.slice().sort((a, b) => (a.EmailAddress < b.EmailAddress ? -1 : 1)), field === 'date' ? 'Date' : 'Email');
    }
    return fail(404, 404, 'Not found');
  };

  return {
    apiKey: API_KEY,
    clients: CLIENTS,
    handler,
    // A new campaign for the first client (opened 15 times, 4 clicks, a
    // bounce), five more opens of its latest campaign, three new trial users,
    // one more unsubscribe and one more suppressed address.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      const a = CLIENTS[0];
      const list = data.campaigns[a.id];
      const latest = list[list.length - 1];
      const fresh = campaign(a, 30, now - 3 * HOUR);
      list.push(fresh);
      const l1 = data.lists[0].ListID;
      data.reports[fresh.CampaignID] = {
        opens: opensOf(fresh, l1, 15, now - 2 * HOUR - 30 * MIN),
        clicks: Array.from({ length: 4 }, (_, i) => ({ ...opensOf(fresh, l1, 1, now - 2 * HOUR + i * MIN)[0], URL: `https://example.com/new/${i}` })),
        bounces: [{ EmailAddress: `gone9@${l1.slice(0, 4)}.example.com`, ListID: l1, BounceType: 'Hard', Date: cm(now - 3 * HOUR + MIN), Reason: 'Unknown user' }],
      };
      data.reports[latest.CampaignID].opens.push(...opensOf(latest, l1, 5, now - 90 * MIN).map((o, i) => ({ ...o, EmailAddress: `late${i}@${l1.slice(0, 4)}.example.com` })));
      const l2 = data.lists[1].ListID;
      for (let k = 0; k < 3; k += 1) data.active[l2].push(subscriber(l2, 900 + k, now - (3 - k) * HOUR, 'Active'));
      data.unsubscribed[l1].push(subscriber(l1, 7000, now - HOUR, 'Unsubscribed'));
      data.suppression[a.id].push({ SuppressionReason: 'Bounced', EmailAddress: 'blocked99@example.com', Date: cm(now - HOUR), State: 'Suppressed' });
    },
  };
};

module.exports = { createCampaignMonitorApi, ORIGIN };
