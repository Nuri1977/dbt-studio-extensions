'use strict';
// Recorded Mailchimp Marketing API (3.0) for the tests: audiences (lists),
// their members, campaigns, campaign reports and automations, in the shape
// of Mailchimp's API reference, served the way the endpoints answer: count
// (at most 1,000) and offset, since_last_changed, since_create_time and
// since_send_time filters, sort_field and sort_dir, the API root, basic auth
// with the key as the password on the key's data center, and one 429. Not
// captured from a real account.

const crypto = require('node:crypto');

const KEY = 'recordedMailchimpKeyNotReal-us21';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', '+00:00');
const LISTS = [['a1b2c3d4e5', 'Newsletter', 1250], ['f6g7h8i9j0', 'Customers', 300], ['k1l2m3n4o5', 'Beta testers', 40]];

const member = (listIdx, j, changed) => {
  const email = `member${j}.l${listIdx}@example.com`;
  return {
    id: crypto.createHash('md5').update(email).digest('hex'), email_address: email, unique_email_id: `u${listIdx}${j}`, contact_id: `c${listIdx}${j}`, full_name: `Member ${j}`, web_id: 100000 * (listIdx + 1) + j, email_type: 'html', status: j % 17 === 0 ? 'unsubscribed' : 'subscribed', unsubscribe_reason: undefined,
    merge_fields: { FNAME: 'Member', LNAME: String(j), ADDRESS: '', PHONE: '' }, interests: {}, stats: { avg_open_rate: (j % 10) / 10, avg_click_rate: (j % 5) / 10 }, ip_signup: '', timestamp_signup: '', ip_opt: '203.0.113.7', timestamp_opt: iso(T0 + j * 5 * HOUR - HOUR), member_rating: 1 + (j % 5),
    last_changed: iso(changed || T0 + j * 5 * HOUR + listIdx * HOUR), language: '', vip: j % 50 === 0, email_client: '', location: { latitude: 41.99, longitude: 21.43, gmtoff: 1, dstoff: 2, country_code: 'MK', timezone: 'Europe/Skopje', region: '' }, source: 'Admin Add', tags_count: j % 4 ? 0 : 1, tags: j % 4 ? [] : [{ id: 31, name: 'Customer' }], list_id: LISTS[listIdx][0],
  };
};
const campaign = (k, created, sent) => ({
  id: `cmp${String(k).padStart(7, '0')}`, web_id: 5000 + k, type: k % 10 ? 'regular' : 'plaintext', create_time: iso(created), archive_url: `https://eepurl.com/c${k}`, long_archive_url: '', status: sent ? 'sent' : 'save', emails_sent: sent ? 1000 + k : 0, send_time: sent ? iso(sent) : '', content_type: 'template', needs_block_refresh: false, resendable: !!sent,
  recipients: { list_id: LISTS[k % 3][0], list_is_active: true, list_name: LISTS[k % 3][1], segment_text: '', recipient_count: LISTS[k % 3][2] },
  settings: { subject_line: `News ${k}`, preview_text: '', title: `Campaign ${k}`, from_name: 'Rosetta', reply_to: 'news@example.com', use_conversation: false, to_name: '', folder_id: '', authenticate: true, auto_footer: false, inline_css: false, auto_tweet: false, fb_comments: true, timewarp: false, template_id: 10, drag_and_drop: true },
  tracking: { opens: true, html_clicks: true, text_clicks: false, goal_tracking: false, ecomm360: false, google_analytics: '', clicktale: '' }, report_summary: sent ? { opens: 400 + k, unique_opens: 300 + k, open_rate: 0.3, clicks: 50, subscriber_clicks: 40, click_rate: 0.04 } : undefined,
});
const report = (c) => ({ id: c.id, campaign_title: c.settings.title, type: c.type, list_id: c.recipients.list_id, list_is_active: true, list_name: c.recipients.list_name, subject_line: c.settings.subject_line, preview_text: '', emails_sent: c.emails_sent, abuse_reports: 0, unsubscribed: c.web_id % 7, send_time: c.send_time, bounces: { hard_bounces: 2, soft_bounces: 5, syntax_errors: 0 }, forwards: { forwards_count: 0, forwards_opens: 0 }, opens: { opens_total: 400, unique_opens: 300, open_rate: 0.3, last_open: c.send_time }, clicks: { clicks_total: 50, unique_clicks: 45, unique_subscriber_clicks: 40, click_rate: 0.04, last_click: c.send_time }, list_stats: { sub_rate: 0, unsub_rate: 0.1, open_rate: 30, click_rate: 4 }, ecommerce: { total_orders: 0, total_spent: 0, total_revenue: 0 } });

const createMailchimpApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    const campaigns = Array.from({ length: 85 }, (_, k) => {
      const created = T0 + (k + 1) * 160 * HOUR;
      return campaign(k + 1, created, (k + 1) % 6 ? created + 20 * HOUR : null);
    });
    data = {
      members: LISTS.map(([, , n], L) => Array.from({ length: n }, (_, j) => member(L, j + 1))),
      campaigns,
      automations: Array.from({ length: 4 }, (_, k) => ({ id: `aut${k}`, create_time: iso(T0 + k * 24 * HOUR), start_time: iso(T0 + k * 24 * HOUR + HOUR), status: k === 3 ? 'paused' : 'sending', emails_sent: 100 * k, recipients: { list_id: LISTS[k % 3][0], list_is_active: true, list_name: LISTS[k % 3][1] }, settings: { title: ['Welcome', 'Birthday', 'Win back', 'Abandoned cart'][k], from_name: 'Rosetta', reply_to: 'news@example.com', use_conversation: false, to_name: '', authenticate: true, auto_footer: false, inline_css: false }, tracking: { opens: true }, report_summary: { opens: 10 * k, unique_opens: 8 * k, open_rate: 0.4, clicks: k, subscriber_clicks: k, click_rate: 0.05 } })),
    };
  };
  build();
  const since = (req, name) => (req.query.get(name) ? Date.parse(req.query.get(name)) : -Infinity);
  const pageOf = (req, rows, key, extra = {}) => {
    const count = Math.min(Number(req.query.get('count') || 10), 1000);
    const offset = Number(req.query.get('offset') || 0);
    return { json: { [key]: rows.slice(offset, offset + count), ...extra, total_items: rows.length, _links: [] } };
  };

  const handler = (req) => {
    const auth = String(req.headers.authorization || '');
    const pass = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString().split(':').slice(1).join(':') : '';
    if (pass !== KEY) return { status: 401, json: { type: 'https://mailchimp.com/developer/marketing/docs/errors/', title: 'API Key Invalid', status: 401, detail: "Your API key may be invalid, or you've attempted to access the wrong datacenter.", instance: 'e1' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { title: 'Too Many Requests', status: 429, detail: 'You have exceeded the limit of 10 simultaneous connections.' } };
    if (req.path === '/3.0/' || req.path === '/3.0') return { json: { account_id: 'acc123', login_id: 'log1', account_name: 'Rosetta', email: 'owner@example.com', first_name: 'Owner', last_name: 'One', username: 'rosetta', role: 'owner', member_since: '2023-01-01T00:00:00+00:00', pricing_plan_type: 'monthly', account_timezone: 'Europe/Skopje', account_industry: 'Software', contact: { company: 'Rosetta', addr1: '', city: 'Skopje', country: 'MK' }, total_subscribers: 1590 } };
    if (req.path === '/3.0/lists') {
      const lists = LISTS.map(([id, name], L) => ({ id, web_id: 900 + L, name, contact: { company: 'Rosetta', address1: 'Street 1', city: 'Skopje', state: '', zip: '1000', country: 'MK', phone: '' }, permission_reminder: 'You signed up on our site.', use_archive_bar: true, campaign_defaults: { from_name: 'Rosetta', from_email: 'news@example.com', subject: '', language: 'en' }, notify_on_subscribe: '', notify_on_unsubscribe: '', date_created: iso(T0 - (L + 1) * 30 * 24 * HOUR), list_rating: 3, email_type_option: false, subscribe_url_short: `https://eepurl.com/l${L}`, subscribe_url_long: '', beamer_address: '', visibility: 'pub', double_optin: L === 0, has_welcome: false, marketing_permissions: false, modules: [], stats: { member_count: data.members[L].filter((m) => m.status === 'subscribed').length, unsubscribe_count: data.members[L].filter((m) => m.status === 'unsubscribed').length, cleaned_count: 0, open_rate: 31.5, click_rate: 3.2, campaign_count: 20 } }));
      return pageOf(req, lists, 'lists');
    }
    const m = /^\/3\.0\/lists\/([^/]+)\/members$/.exec(req.path);
    if (m) {
      const L = LISTS.findIndex(([id]) => id === m[1]);
      if (L < 0) return { status: 404, json: { title: 'Resource Not Found', status: 404, detail: 'The requested resource could not be found.' } };
      const from = since(req, 'since_last_changed');
      const rows = data.members[L].filter((x) => Date.parse(x.last_changed) >= from);
      if (req.query.get('sort_field') === 'last_changed') rows.sort((a, b) => (req.query.get('sort_dir') === 'DESC' ? -1 : 1) * (Date.parse(a.last_changed) - Date.parse(b.last_changed)));
      return pageOf(req, rows, 'members', { list_id: m[1] });
    }
    if (req.path === '/3.0/campaigns') {
      const rows = data.campaigns.filter((c) => Date.parse(c.create_time) >= since(req, 'since_create_time'));
      if (req.query.get('sort_field') === 'create_time') rows.sort((a, b) => (req.query.get('sort_dir') === 'DESC' ? -1 : 1) * (Date.parse(a.create_time) - Date.parse(b.create_time)));
      return pageOf(req, rows, 'campaigns');
    }
    if (req.path === '/3.0/reports') return pageOf(req, data.campaigns.filter((c) => c.status === 'sent' && Date.parse(c.send_time) >= since(req, 'since_send_time')).map(report), 'reports');
    if (req.path === '/3.0/automations') return pageOf(req, data.automations, 'automations');
    return { status: 404, json: { title: 'Resource Not Found', status: 404, detail: 'The requested resource could not be found.' } };
  };

  return {
    key: KEY,
    handler,
    reset: build,
    // 6 new members of the newsletter, 2 customers who unsubscribed, a sent
    // campaign and a draft.
    advance: () => {
      const now = Date.now() - 5 * 60000;
      for (let k = 1; k <= 6; k += 1) data.members[0].push(member(0, 1250 + k, now + k * 1000));
      for (const j of [5, 6]) Object.assign(data.members[1][j - 1], { status: 'unsubscribed', last_changed: iso(now + 10000 + j * 1000) });
      data.campaigns.push(campaign(86, now + 20000, now + 21000), campaign(87, now + 30000, null));
    },
  };
};

module.exports = { createMailchimpApi, KEY };
