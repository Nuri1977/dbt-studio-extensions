'use strict';
// Recorded Instantly API v2 for the tests, written by hand in the shape of
// Instantly's API reference (developer.instantly.ai); NOT captured from a
// real workspace. Every name in it is made up.
//
// Bearer API key. Lists answer { items, next_starting_after } and take limit
// and starting_after; leads are listed with POST /leads/list and a JSON body.
// Emails take min_timestamp_created and sort_order. Errors are
// { statusCode, error, message }; one 429 on the way.

const ORIGIN = 'https://api.instantly.ai';
const KEY = 'instantly_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createInstantlyApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const campaigns = [0, 1, 2].map((k) => ({ id: `cmp-${k}`, name: `Outreach ${k}`, status: k === 2 ? 2 : 1, pl_value: 100, is_evergreen: false, campaign_schedule: { schedules: [] }, sequences: [{ steps: [] }], email_list: [`seller${k}@send.example`], daily_limit: 50, stop_on_reply: true, link_tracking: false, open_tracking: true, text_only: false, email_gap: 10, organization: 'org-1', timestamp_created: iso(NOW - 90 * 24 * HOUR), timestamp_updated: iso(NOW - k * HOUR) }));
  const leads = Array.from({ length: 230 }, (_, k) => ({ id: `lead-${String(k).padStart(3, '0')}`, email: `buyer${k}@corp.example`, first_name: 'Buyer', last_name: String(k), company_name: `Corp ${k % 20}`, company_domain: `corp${k % 20}.example`, website: null, phone: null, personalization: null, campaign: campaigns[k % 3].id, list_id: null, status: 1, lt_interest_status: k % 11 === 0 ? 1 : null, esp_code: 1, email_open_count: k % 4, email_reply_count: k % 9 === 0 ? 1 : 0, email_click_count: 0, payload: { title: 'Head of data' }, organization: 'org-1', timestamp_last_contact: iso(NOW - k * HOUR), timestamp_created: iso(NOW - 60 * 24 * HOUR + k * HOUR), timestamp_updated: iso(NOW - k * HOUR) }));
  const accounts = [0, 1, 2].map((k) => ({ email: `seller${k}@send.example`, first_name: 'Sam', last_name: String(k), status: 1, provider_code: 2, setup_pending: false, warmup_status: 1, daily_limit: 40, sending_gap: 10, stat_warmup_score: 98.5, organization: 'org-1', timestamp_last_used: iso(NOW - HOUR), timestamp_created: iso(NOW - 200 * 24 * HOUR), timestamp_updated: iso(NOW - HOUR) }));
  const email = (k, t) => ({ id: `em-${String(k).padStart(4, '0')}`, message_id: `<m${k}@send.example>`, thread_id: `th-${Math.floor(k / 2)}`, subject: `Quick question ${k}`, from_address_email: `seller${k % 3}@send.example`, to_address_email_list: `buyer${k}@corp.example`, cc_address_email_list: null, eaccount: `seller${k % 3}@send.example`, campaign_id: campaigns[k % 3].id, lead: `buyer${k}@corp.example`, ue_type: k % 2 ? 2 : 1, step: '0_0_0', is_unread: k % 2 === 1, i_status: null, ai_interest_value: null, content_preview: 'Hi there', timestamp_email: iso(t), timestamp_created: iso(t) });
  // 120 emails, one every 6 hours over the last 30 days.
  const emails = Array.from({ length: 120 }, (_, k) => email(k, NOW - (120 - k) * 6 * HOUR));

  const after = (rows, key, from, limit) => {
    const i = from ? rows.findIndex((r) => r[key] === from) + 1 : 0;
    const items = rows.slice(i, i + limit);
    return { json: { items, next_starting_after: i + limit < rows.length ? items[items.length - 1][key] : undefined } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { statusCode: 401, error: 'Unauthorized', message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { statusCode: 429, error: 'Too Many Requests', message: 'Rate limit exceeded' } };
    const p = req.path.replace('/api/v2', '');
    const q = req.query;
    if (p === '/workspaces/current') return { json: { id: 'org-1', name: 'Growth team' } };
    if (p === '/campaigns') return after(campaigns, 'id', q.get('starting_after'), Number(q.get('limit') || 10));
    if (p === '/accounts') return after(accounts, 'email', q.get('starting_after'), Number(q.get('limit') || 10));
    if (p === '/leads/list') {
      if (req.method !== 'POST') return { status: 404, json: { statusCode: 404, error: 'Not Found', message: 'Route not found' } };
      const b = req.body || {};
      return after(leads, 'id', b.starting_after, Number(b.limit || 10));
    }
    if (p === '/emails') {
      if (q.get('sort_order') !== 'asc') return { status: 400, json: { statusCode: 400, error: 'Bad Request', message: 'expected asc' } };
      const min = q.get('min_timestamp_created');
      return after(emails.filter((e) => !min || e.timestamp_created >= min), 'id', q.get('starting_after'), Number(q.get('limit') || 10));
    }
    return { status: 404, json: { statusCode: 404, error: 'Not Found', message: 'Route not found' } };
  };

  return { key: KEY, handler, advance: () => { emails.push(email(120, NOW + HOUR)); } };
};

module.exports = { createInstantlyApi, ORIGIN };
