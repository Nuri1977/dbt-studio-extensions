'use strict';
// Recorded Postmark API for the tests, written by hand in the shape of
// Postmark's own API documentation (postmarkapp.com/developer); NOT captured
// from a real account. Every server, address and message in it is made up.
//
// https://api.postmarkapp.com, signed in with the X-Postmark-Server-Token
// header. Lists take count (at most 500) and offset (count + offset at most
// 10,000) and answer { TotalCount, <List> }. Outbound messages and bounces
// take fromdate and todate (days, inclusive) in Postmark's own time zone,
// US Eastern (taken here as UTC-5), and their times carry that offset.
// Errors are { ErrorCode, Message }; one 429 on the way.

const ORIGIN = 'https://api.postmarkapp.com';
const TOKEN = 'recorded-postmark-0000-0000-000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const EST = -5 * HOUR;

// Postmark's time text for a time: Eastern clock time and its offset.
const pm = (t) => `${new Date(t + EST).toISOString().slice(0, 19)}.0000000-05:00`;
const dayOf = (t) => new Date(t + EST).toISOString().slice(0, 10);
const fail = (status, message, code = 10) => ({ status, json: { ErrorCode: code, Message: message } });

const createPostmarkApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const message = (k, t) => ({
    Tag: k % 3 ? 'welcome' : 'receipt', MessageID: `0a1b2c3d-0000-4000-8000-${String(k).padStart(12, '0')}`, MessageStream: k % 10 ? 'outbound' : 'broadcast',
    To: [{ Email: `person${k % 70}@example.com`, Name: null }], Cc: [], Bcc: [], Recipients: [`person${k % 70}@example.com`], ReceivedAt: pm(t), _t: t,
    From: '"Acme" <hello@acme.example>', Subject: `Message ${k}`, Attachments: [], Status: 'Sent', TrackOpens: true, TrackLinks: 'HtmlOnly', Metadata: { order: String(k) }, Sandboxed: false,
  });
  // A message every 20 minutes from 10 days ago (plus 6 hours) to 2 hours
  // before UTC midnight today (697), 600 more on one day five days ago (one
  // a minute, so that day takes two pages), and 50 more three weeks ago,
  // before the start date.
  const messages = [];
  for (let k = 0; k < 697; k += 1) messages.push(message(k, MIDNIGHT - 10 * DAY + 6 * HOUR + k * 20 * MINUTE));
  for (let k = 0; k < 600; k += 1) messages.push(message(1000 + k, MIDNIGHT - 5 * DAY + 10 * HOUR + k * MINUTE + 30000));
  for (let k = 0; k < 50; k += 1) messages.push(message(2000 + k, MIDNIGHT - 21 * DAY + k * HOUR));
  const bounce = (k, t) => ({ ID: 700000 + k, Type: k % 4 ? 'HardBounce' : 'SoftBounce', TypeCode: k % 4 ? 1 : 4096, Name: k % 4 ? 'Hard bounce' : 'Soft bounce', Tag: 'welcome', MessageID: messages[k].MessageID, ServerID: 23, MessageStream: 'outbound', Description: 'The server was unable to deliver your message', Details: 'smtp;550 5.1.1 unknown user', Email: `gone${k}@example.com`, From: 'hello@acme.example', BouncedAt: pm(t), _t: t, DumpAvailable: true, Inactive: k % 4 !== 0, CanActivate: true, Subject: `Message ${k}` });
  // A bounce every 8 hours over the same 10 days (29).
  const bounces = Array.from({ length: 29 }, (_, k) => bounce(k, MIDNIGHT - 10 * DAY + 7 * HOUR + k * 8 * HOUR));
  const data = {
    server: { ID: 23, Name: 'Acme production', ApiTokens: [TOKEN], Color: 'blue', SmtpApiActivated: true, RawEmailEnabled: false, DeliveryType: 'Live', ServerLink: 'https://account.postmarkapp.com/servers/23/streams', InboundAddress: 'abc123@inbound.postmarkapp.com', InboundHookUrl: '', InboundDomain: '', TrackOpens: true, TrackLinks: 'HtmlOnly', IncludeBounceContentInHook: false, EnableSmtpApiErrorHooks: false },
    streams: [
      { ID: 'outbound', ServerID: 23, Name: 'Default Transactional Stream', Description: '', MessageStreamType: 'Transactional', CreatedAt: '2024-01-10T09:00:00-05:00', UpdatedAt: null, ArchivedAt: null, SubscriptionManagementConfiguration: { UnsubscribeHandlingType: 'None' } },
      { ID: 'inbound', ServerID: 23, Name: 'Default Inbound Stream', Description: '', MessageStreamType: 'Inbound', CreatedAt: '2024-01-10T09:00:00-05:00', UpdatedAt: null, ArchivedAt: null, SubscriptionManagementConfiguration: { UnsubscribeHandlingType: 'None' } },
      { ID: 'broadcast', ServerID: 23, Name: 'Newsletter', Description: 'Monthly news', MessageStreamType: 'Broadcasts', CreatedAt: '2024-02-01T09:00:00-05:00', UpdatedAt: '2025-03-01T10:00:00-05:00', ArchivedAt: null, SubscriptionManagementConfiguration: { UnsubscribeHandlingType: 'Postmark' } },
    ],
    templates: Array.from({ length: 12 }, (_, k) => ({ Active: k !== 11, TemplateId: 9000 + k, Name: `Template ${k}`, Alias: k ? `tpl-${k}` : null, TemplateType: k < 2 ? 'Layout' : 'Standard', LayoutTemplate: k < 2 ? null : 'tpl-1' })),
    suppressions: {
      outbound: Array.from({ length: 9 }, (_, k) => ({ EmailAddress: `gone${k}@example.com`, SuppressionReason: k % 3 ? 'HardBounce' : 'SpamComplaint', Origin: 'Recipient', CreatedAt: pm(MIDNIGHT - 9 * DAY + k * HOUR) })),
      broadcast: Array.from({ length: 4 }, (_, k) => ({ EmailAddress: `optout${k}@example.com`, SuppressionReason: 'ManualSuppression', Origin: 'Customer', CreatedAt: pm(MIDNIGHT - 8 * DAY + k * HOUR) })),
    },
  };
  const strip = (r) => { const { _t, ...rest } = r; return rest; };

  const paged = (req, rows, key) => {
    const count = Number(req.query.get('count'));
    const offset = Number(req.query.get('offset'));
    if (!(count >= 1 && count <= 500)) return fail(422, "The 'count' parameter must be between 1 and 500.", 600);
    if (!(offset >= 0) || count + offset > 10000) return fail(422, "The 'offset' parameter is out of range.", 601);
    return { json: { TotalCount: rows.length, [key]: rows.slice(offset, offset + count).map(strip) } };
  };
  const byDay = (req, rows, key) => {
    const from = req.query.get('fromdate');
    const to = req.query.get('todate');
    if (!/^\d{4}-\d\d-\d\d$/.test(from || '') || !/^\d{4}-\d\d-\d\d$/.test(to || '')) return fail(422, 'fromdate and todate must be dates', 602);
    return paged(req, rows.filter((r) => dayOf(r._t) >= from && dayOf(r._t) <= to).sort((a, b) => b._t - a._t), key);
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers['x-postmark-server-token'] !== TOKEN) return fail(401, "Request does not contain a valid Server token.", 10);
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { ErrorCode: 429, Message: 'Rate limit exceeded' } };
    const p = req.path;
    if (p === '/server') return { json: data.server };
    if (p === '/message-streams') return { json: { MessageStreams: data.streams, TotalCount: data.streams.length } };
    if (p === '/templates') return paged(req, data.templates, 'Templates');
    if (p === '/messages/outbound') return byDay(req, messages, 'Messages');
    if (p === '/bounces') return byDay(req, bounces, 'Bounces');
    const m = /^\/message-streams\/(\w+)\/suppressions\/dump$/.exec(p);
    if (m) return { json: { Suppressions: data.suppressions[m[1]] || [] } };
    return fail(404, `Not found: ${p}`, 404);
  };

  return {
    token: TOKEN,
    handler,
    messages: () => messages,
    // Three new messages and one new bounce today; a new template.
    advance: () => {
      const now = Date.now();
      messages.push(message(5000, now - 30 * MINUTE), message(5001, now - 20 * MINUTE), message(5002, now - 10 * MINUTE));
      bounces.push(bounce(29, now - 15 * MINUTE));
      data.templates.push({ ...data.templates[5], TemplateId: 9100, Name: 'New template', Alias: 'tpl-new' });
    },
  };
};

module.exports = { createPostmarkApi, ORIGIN };
