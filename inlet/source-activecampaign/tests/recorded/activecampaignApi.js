'use strict';
// Recorded ActiveCampaign API v3 for the tests, written by hand in the shape
// of ActiveCampaign's own developer reference; NOT captured from a real
// account.
//
// https://<account>.api-us1.com/api/3, signed in with the Api-Token header.
// Lists answer { <collection>: [...], meta: { total: "<n>" } }, with limit
// (20 by default, 100 at most) and offset. Ids, counts and flags are text
// ("42", "1"); times carry the account's offset (-05:00 here). Contacts
// take orders[id]=ASC with id_greater, and filters[updated_after] (a day,
// read in the account's time zone); deals take filters[updated_after] too.
// Lists hold email lists unless filters[channel] is all or sms. dealGroups
// also sends the stages. A refused key answers 403, and one request answers
// 429 with Retry-After, as the rate limit (5 requests a second) does.

const ORIGIN = 'https://rosetta-test.api-us1.com';
const API_KEY = 'recorded-activecampaign-api-key';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const ZONE = -5 * HOUR;

// ActiveCampaign writes times in the account's zone: 2025-01-01T10:00:00-05:00.
const ts = (t) => `${new Date(t + ZONE).toISOString().slice(0, 19)}-05:00`;
const str = (v) => String(v);
const fail = (status, message) => ({ status, json: { message } });
const invalid = (title, detail) => ({ status: 400, json: { errors: [{ title, detail, code: 'invalid' }] } });

const createActiveCampaignApi = () => {
  let data;
  let calls = 0;
  let nextId;

  const contact = (k, updated) => ({
    cdate: ts(updated - 20 * DAY),
    email: `person${k}@example.com`,
    phone: k % 3 ? `+1555000${String(k).padStart(4, '0')}` : '',
    firstName: `First${k}`,
    lastName: `Last${k}`,
    orgid: k % 4 ? str(1 + (k % 45)) : '0',
    orgname: k % 4 ? `Company ${1 + (k % 45)}` : '',
    segmentio_id: '',
    bounced_hard: k % 50 === 7 ? '1' : '0',
    bounced_soft: '0',
    bounced_date: k % 50 === 7 ? '2025-02-01' : '0000-00-00',
    ip: '0',
    ua: null,
    hash: `h${k}`,
    socialdata_lastcheck: null,
    email_local: '',
    email_domain: 'example.com',
    sentcnt: str(k % 9),
    rating_tstamp: null,
    gravatar: '0',
    deleted: '0',
    anonymized: '0',
    adate: null,
    udate: ts(updated),
    edate: null,
    deleted_at: null,
    created_utc_timestamp: new Date(updated - 20 * DAY).toISOString().slice(0, 19).replace('T', ' '),
    updated_utc_timestamp: new Date(updated).toISOString().slice(0, 19).replace('T', ' '),
    created_timestamp: ts(updated - 20 * DAY),
    updated_timestamp: ts(updated),
    created_by: '1',
    updated_by: str(1 + (k % 4)),
    last_click_date: k % 5 === 0 ? ts(updated - DAY) : null,
    last_open_date: k % 2 === 0 ? ts(updated - DAY) : null,
    best_send_hour: str(k % 24),
    sms_consent: 'unknown',
    open_tracking_optout: k % 30 === 1 ? '1' : '0',
    links: { contactLists: `${ORIGIN}/api/3/contacts/${k}/contactLists` },
    id: str(k),
    organization: k % 4 ? str(1 + (k % 45)) : null,
  });

  const deal = (k, updated, status = k % 3) => ({
    owner: str(1 + (k % 4)),
    contact: str(1 + (k % 260)),
    organization: str(1 + (k % 45)),
    group: k % 5 ? '1' : '2',
    stage: str(1 + (k % 7)),
    title: `Deal ${k}`,
    description: k % 2 ? `About deal ${k}` : '',
    percent: '0',
    cdate: ts(updated - 10 * DAY),
    mdate: ts(updated),
    nextdate: k % 4 === 0 ? ts(updated + 5 * DAY) : null,
    nexttaskid: k % 4 === 0 ? str(900 + k) : '0',
    value: str(10000 * (1 + (k % 20))),
    currency: k % 6 ? 'usd' : 'eur',
    winProbability: k % 10 === 0 ? null : 40 + (k % 50),
    winProbabilityMdate: null,
    status: str(status),
    activitycount: str(k % 12),
    nextdealid: '0',
    edate: status === 0 ? null : ts(updated),
    links: { dealActivities: `${ORIGIN}/api/3/deals/${k}/dealActivities` },
    id: str(k),
    isDisabled: 0,
    account: str(1 + (k % 45)),
    customerAccount: str(1 + (k % 45)),
  });

  const subscription = (k) => {
    const unsub = k % 10 === 3;
    const at = T0 + k * 6 * HOUR;
    return {
      contact: str(1 + (k % 260)),
      list: str(1 + (k % 5)),
      form: k % 4 ? null : '2',
      seriesid: k % 7 ? '0' : '3',
      sdate: ts(at),
      udate: unsub ? ts(at + 4 * DAY) : null,
      status: unsub ? '2' : '1',
      responder: '1',
      sync: '0',
      unsubreason: unsub ? 'Too many emails' : null,
      campaign: unsub ? '4' : null,
      message: unsub ? '7' : null,
      first_name: `First${1 + (k % 260)}`,
      last_name: `Last${1 + (k % 260)}`,
      ip4Sub: '0',
      sourceid: '0',
      autosyncLog: null,
      ip4_last: '0',
      ip4Unsub: '0',
      created_timestamp: ts(at),
      updated_timestamp: ts(unsub ? at + 4 * DAY : at),
      created_by: null,
      updated_by: null,
      unsubscribeAutomation: null,
      channel: 'email',
      links: {},
      id: str(k + 1),
      automation: null,
    };
  };

  const build = () => {
    const users = Array.from({ length: 4 }, (_, k) => ({ username: k ? `user${k}` : 'admin', firstName: `User${k}`, lastName: 'Rosetta', email: k ? `user${k}@example.com` : 'admin@example.com', phone: '', signature: null, links: {}, id: str(k + 1) }));
    // Contacts: 30 last changed in mid 2024, two on the last day of 2024
    // (10:00 and 20:00 in the account's zone, 15:00 and 01:00 UTC), then one
    // a day from 2025.
    const contacts = Array.from({ length: 260 }, (_, i) => {
      const k = i + 1;
      let updated;
      if (k <= 30) updated = Date.parse('2024-06-01T12:00:00Z') + k * DAY;
      else if (k === 31) updated = Date.parse('2024-12-31T15:00:00Z');
      else if (k === 32) updated = Date.parse('2025-01-01T01:00:00Z');
      else updated = T0 + (k - 32) * DAY + 3 * HOUR;
      return contact(k, updated);
    });
    // Deals: 20 last changed in 2024, then one every 2 days.
    const deals = Array.from({ length: 140 }, (_, i) => {
      const k = i + 1;
      return deal(k, k <= 20 ? Date.parse('2024-03-01T12:00:00Z') + k * 3 * DAY : T0 + (k - 20) * 2 * DAY + 5 * HOUR);
    });
    const contactLists = Array.from({ length: 300 }, (_, k) => subscription(k));
    const stages = Array.from({ length: 7 }, (_, k) => ({ cardRegion1: 'title', cardRegion2: 'next-action', cardRegion3: 'show-avatar', cardRegion4: 'contact-fullname-orgname', cardRegion5: 'value', cdate: ts(T0 - 300 * DAY), color: '32B0FC', dealOrder: 'next-action DESC', group: k < 5 ? '1' : '2', id: str(k + 1), links: { group: `${ORIGIN}/api/3/dealStages/${k + 1}/group` }, order: str(k < 5 ? k + 1 : k - 4), title: `Stage ${k + 1}`, udate: ts(T0 - (200 - k) * DAY), width: '280' }));
    const dealGroups = [
      { allgroups: '1', allusers: '1', autoassign: '1', cdate: ts(T0 - 300 * DAY), currency: 'usd', id: '1', links: {}, stages: ['1', '2', '3', '4', '5'], title: 'Sales', udate: ts(T0 - 100 * DAY) },
      { allgroups: '0', allusers: '0', autoassign: '0', cdate: ts(T0 - 200 * DAY), currency: 'eur', id: '2', links: {}, stages: ['6', '7'], title: 'Partners', udate: ts(T0 - 50 * DAY) },
    ];
    const accounts = Array.from({ length: 45 }, (_, k) => ({ id: str(k + 1), name: `Company ${k + 1}`, accountUrl: k % 3 ? `https://company${k + 1}.example.com` : null, owner: str(1 + (k % 4)), contactCount: str(5 + (k % 7)), dealCount: str(k % 4), createdTimestamp: ts(T0 - (400 - k) * DAY), updatedTimestamp: ts(T0 + k * DAY), links: {} }));
    const lists = Array.from({ length: 6 }, (_, k) => ({ stringid: `list-${k + 1}`, userid: '1', name: k === 5 ? 'SMS alerts' : `Newsletter ${k + 1}`, cdate: ts(T0 - (300 - k) * DAY), udate: k % 2 ? ts(T0 + k * DAY) : null, p_use_tracking: '1', private: k === 4 ? '1' : '0', sender_name: 'Rosetta Test', sender_addr1: '1 Main St', sender_city: 'Springfield', sender_country: 'US', sender_url: 'https://example.com', sender_reminder: 'You signed up on our site.', send_last_broadcast: '0', channel: k === 5 ? 'sms' : 'email', description: k === 5 ? 'Texts' : '', created_timestamp: ts(T0 - (300 - k) * DAY), updated_timestamp: ts(T0 + k * DAY), created_by: '1', updated_by: null, non_deleted_subscribers: str(60 + k), active_subscribers: str(55 + k), links: {}, id: str(k + 1), user: '1' }));
    const tags = Array.from({ length: 130 }, (_, k) => ({ tagType: k % 10 === 9 ? 'template' : 'contact', tag: `tag-${k + 1}`, description: k % 3 ? '' : `Tag ${k + 1}`, cdate: ts(T0 - (500 - k) * DAY), links: {}, id: str(k + 1) }));
    const campaigns = Array.from({ length: 25 }, (_, k) => ({ type: k % 5 === 4 ? 'split' : 'single', userid: '1', segmentid: '0', bounceid: '-1', realcid: '0', sendid: '0', threadid: '0', seriesid: k % 6 === 0 ? '3' : '0', formid: '0', basetemplateid: '0', basemessageid: '0', addressid: '0', source: 'web', name: `Campaign ${k + 1}`, cdate: ts(T0 + k * 10 * DAY), mdate: ts(T0 + k * 10 * DAY + HOUR), sdate: k < 22 ? ts(T0 + k * 10 * DAY + 2 * DAY) : null, ldate: k < 22 ? ts(T0 + k * 10 * DAY + 2 * DAY + HOUR) : null, send_amt: str(k < 22 ? 300 + k : 0), total_amt: str(k < 22 ? 300 + k : 0), opens: str(k < 22 ? 120 + k : 0), uniqueopens: str(k < 22 ? 100 + k : 0), linkclicks: str(k < 22 ? 30 + k : 0), uniquelinkclicks: str(k < 22 ? 25 : 0), subscriberclicks: str(k < 22 ? 20 : 0), forwards: '0', uniqueforwards: '0', hardbounces: str(k % 3), softbounces: str(k % 2), unsubscribes: str(k % 4), unsubreasons: str(k % 2), updates: '0', socialshares: '0', replies: '0', uniquereplies: '0', status: str(k < 22 ? 5 : 0), public: '1', mail_transfer: '0', mail_send: '0', mail_cleanup: '0', mailer_log_file: '0', tracklinks: 'all', tracklinksanalytics: '0', trackreads: '1', trackreadsanalytics: '0', analytics_campaign_name: '', tweet: '0', facebook: '0', survey: '', embed_images: '0', htmlunsub: '1', textunsub: '1', htmlunsubdata: null, textunsubdata: null, recurring: '', willrecur: '0', split_type: 'read', split_content: '0', split_offset: '2', split_offset_type: 'day', split_winner_messageid: '0', split_winner_awaiting: '0', responder_offset: '0', responder_type: 'subscribe', responder_existing: '0', reminder_field: 'sdate', reminder_format: null, reminder_type: 'month_day', reminder_offset: '0', reminder_offset_type: 'day', reminder_offset_sign: '+', reminder_last_cron_run: null, activerss_interval: 'day1', activerss_url: null, activerss_items: '10', ip4: '0', laststep: '', managetext: '0', schedule: '0', scheduleddate: null, waitpreview: '0', deletestamp: null, replysys: '0', links: {}, id: str(k + 1), user: '1', automation: null }));
    const automations = Array.from({ length: 12 }, (_, k) => ({ name: `Automation ${k + 1}`, cdate: ts(T0 - (100 - k) * DAY), mdate: ts(T0 + k * DAY), userid: '1', status: k % 4 === 3 ? '2' : '1', entered: str(50 * (k + 1)), exited: str(40 * (k + 1)), hidden: '0', defaultscreenshot: 'https://example.com/shot.png', screenshot: null, links: {}, id: str(k + 1) }));
    data = { users, contacts, deals, contactLists, stages, dealGroups, accounts, lists, tags, campaigns, automations };
    nextId = { contacts: 261, deals: 141, contactLists: 301, accounts: 46 };
  };
  build();

  // A page of rows: limit (20 by default, 100 at most) and offset.
  const pageOf = (req, key, rows) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 20;
    const offset = req.query.has('offset') ? Number(req.query.get('offset')) : 0;
    if (!(Number.isInteger(limit) && limit >= 1)) return invalid('Invalid limit', 'limit must be a positive whole number');
    if (!(Number.isInteger(offset) && offset >= 0)) return invalid('Invalid offset', 'offset must be zero or more');
    const len = Math.min(limit, 100);
    return { json: { [key]: rows.slice(offset, offset + len), meta: { total: str(rows.length) } } };
  };

  // filters[updated_after]: a day (read as midnight in the account's zone)
  // or a whole time.
  const updatedAfter = (req, rows, field) => {
    const raw = req.query.get('filters[updated_after]');
    if (!raw) return { rows };
    let t;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) t = Date.parse(`${raw}T00:00:00-05:00`);
    else t = Date.parse(raw);
    if (Number.isNaN(t)) return { error: invalid('Invalid date', `The value '${raw}' is not a valid date`) };
    return { rows: rows.filter((r) => Date.parse(r[field]) >= t) };
  };

  const byId = (a, b) => Number(a.id) - Number(b.id);

  const handler = (req) => {
    if (req.headers['api-token'] !== API_KEY) return fail(403, 'Forbidden');
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1', 'ratelimit-limit': '5', 'ratelimit-remaining': '0' }, json: { message: 'Too Many Requests' } };
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const resource = req.path.replace(/^\/api\/3\//, '');
    switch (resource) {
      case 'users/me':
        return { json: { user: data.users[0] } };
      case 'users':
        return pageOf(req, 'users', data.users);
      case 'contacts': {
        const f = updatedAfter(req, data.contacts, 'udate');
        if (f.error) return f.error;
        let rows = f.rows;
        if (req.query.get('orders[id]') === 'ASC') rows = rows.slice().sort(byId);
        else rows = rows.slice().sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
        if (req.query.has('id_greater')) {
          const after = Number(req.query.get('id_greater'));
          if (!Number.isInteger(after)) return invalid('Invalid id_greater', 'id_greater must be a whole number');
          rows = rows.filter((r) => Number(r.id) > after);
        }
        const out = pageOf(req, 'contacts', rows);
        if (out.json) out.json.scoreValues = [];
        return out;
      }
      case 'contactLists':
        return pageOf(req, 'contactLists', data.contactLists);
      case 'deals': {
        const f = updatedAfter(req, data.deals, 'mdate');
        if (f.error) return f.error;
        const rows = req.query.get('orders[id]') === 'ASC' ? f.rows.slice().sort(byId) : f.rows;
        const out = pageOf(req, 'deals', rows);
        if (out.json) out.json.meta.total = rows.length;
        return out;
      }
      case 'dealGroups': {
        const out = pageOf(req, 'dealGroups', data.dealGroups);
        out.json.dealStages = data.stages;
        return out;
      }
      case 'dealStages':
        return pageOf(req, 'dealStages', data.stages);
      case 'accounts':
        return pageOf(req, 'accounts', data.accounts);
      case 'lists': {
        const channel = req.query.get('filters[channel]') || 'email';
        return pageOf(req, 'lists', channel === 'all' ? data.lists : data.lists.filter((l) => l.channel === channel));
      }
      case 'tags':
        return pageOf(req, 'tags', data.tags);
      case 'campaigns':
        return pageOf(req, 'campaigns', data.campaigns);
      case 'automations':
        return pageOf(req, 'automations', data.automations);
      default:
        return fail(404, 'No Result found');
    }
  };

  return {
    host: 'rosetta-test.api-us1.com',
    apiKey: API_KEY,
    handler,
    reset: build,
    // Three new contacts and one changed; a lost deal from 2024 won now and
    // two new deals; three new list subscriptions; a new account.
    advance: () => {
      const now = Date.now();
      for (let j = 0; j < 3; j += 1) data.contacts.push(contact(nextId.contacts++, now - (3 - j) * HOUR));
      Object.assign(data.contacts.find((c) => c.id === '40'), { firstName: 'Renamed', udate: ts(now - 30 * 60 * 1000), updated_timestamp: ts(now - 30 * 60 * 1000) });
      Object.assign(data.deals.find((d) => d.id === '5'), { status: '1', mdate: ts(now - HOUR), edate: ts(now - HOUR) });
      for (let j = 0; j < 2; j += 1) data.deals.push(deal(nextId.deals++, now - (2 - j) * HOUR, 0));
      for (let j = 0; j < 3; j += 1) data.contactLists.push(subscription(nextId.contactLists++ - 1));
      const k = nextId.accounts++;
      data.accounts.push({ id: str(k), name: `Company ${k}`, accountUrl: null, owner: '1', contactCount: '0', dealCount: '0', createdTimestamp: ts(now - HOUR), updatedTimestamp: ts(now - HOUR), links: {} });
    },
  };
};

module.exports = { createActiveCampaignApi, ORIGIN };
