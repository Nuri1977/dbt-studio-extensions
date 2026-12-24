'use strict';
// Recorded Mailjet Email API (v3 REST) for the tests, written by hand from
// Mailjet's own API reference (dev.mailjet.com/email/reference), in the shape
// it documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// https://api.mailjet.com/v3/REST, signed in with HTTP basic (API key and
// secret key); wrong keys are a 401 { ErrorInfo, ErrorMessage, StatusCode }.
// Every resource answers { Count, Data, Total } and takes Limit (at most
// 1000) and Offset. GET /message takes FromTS (Unix seconds or RFC 3339,
// on or after), Sort=ArrivedAt and ShowSubject. One 429 on the way.

const ORIGIN = 'https://api.mailjet.com';
const KEY = 'recordedmailjetapikey00000000001';
const SECRET = 'recordedmailjetsecret0000000002';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const STATUSES = ['sent', 'opened', 'clicked', 'bounce', 'spam', 'unsub', 'blocked'];

const createMailjetApi = () => {
  let data;
  let calls = 0;
  // Message k arrived 15 minutes after message k-1, from 2 days before the
  // start date: 192 of 2,500 are older than 2025-01-01.
  const message = (k, at = T0 - 2 * DAY + k * 15 * MINUTE) => ({
    ID: 1152921504600000 + k,
    UUID: `1ab23cd4-0000-4000-8000-${String(k).padStart(12, '0')}`,
    ArrivedAt: iso(at),
    AttemptCount: 1,
    CampaignID: 7000 + (k % 40),
    ContactID: 9000 + (k % 1250),
    Delay: k % 9 ? 0 : 1.5,
    DestinationID: 14,
    FilterTime: 1,
    IsClickTracked: true,
    IsHTMLPartIncluded: true,
    IsOpenTracked: true,
    IsTextPartIncluded: k % 2 === 0,
    IsUnsubTracked: false,
    MessageSize: 4000 + k,
    SenderID: 100 + (k % 4),
    SpamassassinScore: k % 10 ? 0.4 : 2.1,
    SpamassRules: '',
    StatePermanent: k % 7 === 3,
    Status: STATUSES[k % 7],
    Subject: `Your order #${k} has shipped`,
  });
  const build = () => {
    data = {
      message: Array.from({ length: 2500 }, (_, k) => message(k)),
      campaign: Array.from({ length: 40 }, (_, k) => ({ ID: 7000 + k, CampaignType: k % 2 ? 1 : 2, ClickTracked: true, CreatedAt: iso(T0 - (40 - k) * DAY), CustomValue: k % 5 ? '' : `promo-${k}`, FirstMessageID: 0, FromEmail: 'news@example.com', FromID: 100, FromName: 'Acme', HasHtmlCount: 1, HasTxtCount: 0, ListID: 300 + (k % 6), NewsLetterID: 800 + k, OpenTracked: true, SendEndAt: iso(T0 - (40 - k) * DAY + 3600000), SendStartAt: iso(T0 - (40 - k) * DAY), SpamassScore: 0.5, Status: 2, Subject: `Weekly news ${k}`, UnsubscribeTrackedCount: 0 })),
      contact: Array.from({ length: 1250 }, (_, k) => ({ ID: 9000 + k, Email: `customer${k}@example.com`, Name: k % 3 ? `Customer ${k}` : '', CreatedAt: iso(T0 - (300 - (k % 300)) * DAY), DeliveredCount: k % 20, IsExcludedFromCampaigns: k % 50 === 0, IsOptInPending: false, IsSpamComplaining: k % 97 === 0, LastActivityAt: iso(T0 - (k % 30) * DAY), LastUpdateAt: iso(T0 - (k % 60) * DAY) })),
      contactslist: Array.from({ length: 6 }, (_, k) => ({ ID: 300 + k, Name: `List ${k}`, Address: `l${k}abc`, CreatedAt: iso(T0 - 100 * DAY), IsDeleted: k === 5, SubscriberCount: 200 * (k + 1) })),
      sender: Array.from({ length: 4 }, (_, k) => ({ ID: 100 + k, Email: `sender${k}@example.com`, Name: `Sender ${k}`, Status: k === 3 ? 'Inactive' : 'Active', EmailType: k % 2 ? 'bulk' : 'transactional', IsDefaultSender: k === 0, DNSID: 55, CreatedAt: iso(T0 - 365 * DAY) })),
    };
  };
  build();

  const fromTs = (v) => (v === null ? null : /^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v));

  const handler = (req) => {
    const want = `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`;
    if (req.headers.authorization !== want) return { status: 401, json: { ErrorInfo: '', ErrorMessage: 'API key authentication/authorization failure. You may be unauthorized to access the API or your API key may be expired. Visit API keys management section to check your keys.', StatusCode: 401 } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { ErrorInfo: '', ErrorMessage: 'Too many requests', StatusCode: 429 } };
    const p = req.path.replace(/\/+$/, '').replace(/^\/v3\/REST\//, '');
    if (p === 'myprofile') return { json: { Count: 1, Data: [{ ID: 1, CompanyName: 'Acme Ltd', Firstname: 'Ana', Lastname: 'Example' }], Total: 1 } };
    if (!data[p]) return { status: 404, json: { ErrorInfo: '', ErrorMessage: 'Object not found', StatusCode: 404 } };
    const limit = Number(req.query.get('Limit') ?? 10);
    const offset = Number(req.query.get('Offset') ?? 0);
    if (!(limit >= 1 && limit <= 1000)) return { status: 400, json: { ErrorInfo: '', ErrorMessage: 'Limit must be between 1 and 1000', StatusCode: 400 } };
    let rows = data[p];
    if (p === 'message') {
      const from = fromTs(req.query.get('FromTS'));
      if (from !== null) rows = rows.filter((m) => Date.parse(m.ArrivedAt) >= from);
      if (req.query.get('Sort') === 'ArrivedAt') rows = rows.slice().sort((a, b) => Date.parse(a.ArrivedAt) - Date.parse(b.ArrivedAt));
      if (req.query.get('ShowSubject') !== 'true') rows = rows.map(({ Subject, ...m }) => m);
    }
    const page = rows.slice(offset, offset + limit);
    return { json: { Count: page.length, Data: page, Total: rows.length } };
  };

  return {
    key: KEY,
    secret: SECRET,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Nine new messages, a new contact and a new campaign.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 9; k += 1) data.message.push(message(2500 + k, Math.floor((now - (9 - k) * MINUTE) / 1000) * 1000));
      data.contact.push({ ...data.contact[0], ID: 10250, Email: 'new@example.com', CreatedAt: iso(now) });
      data.campaign.push({ ...data.campaign[0], ID: 7040, Subject: 'Holiday news', CreatedAt: iso(now) });
    },
  };
};

module.exports = { createMailjetApi, ORIGIN };
