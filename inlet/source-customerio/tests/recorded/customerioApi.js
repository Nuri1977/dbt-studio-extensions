'use strict';
// Recorded Customer.io App API for the tests, written by hand in the shape
// of Customer.io's own App API reference; NOT captured from a real account.
//
// https://api.customer.io/v1 (US) and https://api-eu.customer.io/v1 (EU),
// signed in with an App API key as a Bearer token. This workspace is in the
// EU region, so the US servers refuse its key with 401, as Customer.io's
// region page says they do. Lists answer { <things>: [...], next }; next is
// an opaque token sent back as start, empty on the last page. Campaigns,
// broadcasts, segments, transactional messages and snippets come whole.
// Campaign actions come 10 a page; membership up to limit (at most 30,000);
// messages up to limit (at most 1,000), only within start_ts..end_ts (6
// months at most; the last 6 months without them); activities newest first,
// up to limit (at most 100, 10 by default). Unix seconds everywhere. Errors
// as { meta: { error } }, and one 429 (with Retry-After) on the way. Times
// of messages and activities are relative to today.

const US = 'https://api.customer.io';
const EU = 'https://api-eu.customer.io';
const API_KEY = 'recorded-customerio-app-api-key';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const sec = (ms) => Math.floor(ms / 1000);
const fail = (status, error, headers) => ({ status, json: { meta: { error } }, ...(headers ? { headers } : {}) });
const token = (offset) => Buffer.from(`o:${offset}`).toString('base64');
const offsetOf = (start) => (start ? Number(Buffer.from(start, 'base64').toString().replace('o:', '')) : 0);

// Members of each segment.
const MEMBERS = [2500, 40, 0, 1200, 7];

const createCustomerioApi = () => {
  const TODAY = Math.floor(Date.now() / DAY) * DAY;
  const T0 = Date.parse('2025-01-01T00:00:00Z');
  let data;
  let calls = 0;

  const message = (k, at) => ({
    id: `dlv${String(k).padStart(6, '0')}=`,
    deduplicate_id: `dlv${String(k).padStart(6, '0')}=:${sec(at)}`,
    msg_template_id: 40 + (k % 5),
    action_id: 200 + (k % 9),
    parent_action_id: null,
    customer_id: k % 4 ? `cust-${k % 300}` : null,
    customer_identifiers: { cio_id: `c1${(k % 300).toString(16).padStart(6, '0')}`, email: `person${k % 300}@example.com`, id: k % 4 ? `cust-${k % 300}` : null },
    recipient: `person${k % 300}@example.com`,
    subject: k % 3 ? `Hello ${k}` : null,
    metrics: k % 7 === 0 ? { attempted: sec(at) } : { sent: sec(at) + 2, delivered: sec(at) + 5, ...(k % 3 === 0 ? { opened: sec(at) + 600 } : {}) },
    created: sec(at),
    failure_message: k % 7 === 0 ? 'Mailbox does not exist' : null,
    newsletter_id: k % 5 === 0 ? 3 : null,
    content_id: k % 5 === 0 ? 11 : null,
    campaign_id: k % 5 ? 1 + (k % 4) : null,
    broadcast_id: null,
    trigger_event_id: k % 6 === 0 ? `01HEVT${k}` : null,
    type: ['email', 'email', 'push', 'twilio', 'in_app'][k % 5],
    forgotten: false,
  });

  const activity = (k, at) => ({
    id: `01J${String(k).padStart(23, '0')}`,
    customer_id: `cust-${k % 120}`,
    customer_identifiers: { cio_id: `c1${(k % 120).toString(16).padStart(6, '0')}`, email: `person${k % 120}@example.com`, id: `cust-${k % 120}` },
    data: k % 3 === 0 ? { delivery_id: `dlv${k}=`, delivered: null, opened: null } : { plan: ['free', 'team'][k % 2] },
    delivery_id: k % 3 === 0 ? `dlv${k}=` : null,
    delivery_type: k % 3 === 0 ? 'email' : null,
    name: k % 3 === 0 ? null : ['plan', 'signed_up', 'viewed_page'][k % 3],
    timestamp: sec(at),
    type: k % 3 === 0 ? 'sent_email' : k % 3 === 1 ? 'attribute_change' : 'event',
    url: null,
  });

  const newsletter = (k) => ({
    id: k + 1,
    deduplicate_id: `${k + 1}:${sec(T0 + k * DAY)}`,
    name: `Newsletter ${k + 1}`,
    type: k % 4 ? 'email' : 'push',
    send_state: k % 10 === 9 ? 'draft' : 'sent',
    tags: k % 2 ? ['monthly'] : [],
    content_ids: [k * 2 + 1, k * 2 + 2],
    recipient_segment_ids: [1 + (k % 5)],
    subscription_topic_id: k % 3 ? 1 : null,
    scheduled_at: null,
    sent_at: k % 10 === 9 ? null : sec(T0 + k * DAY + HOUR),
    created: sec(T0 + k * DAY),
    updated: sec(T0 + k * DAY + 2 * HOUR),
  });

  const member = (s, k) => ({
    cio_id: `s${s}m${String(k).padStart(6, '0')}`,
    id: k % 10 === 3 ? null : `cust-${s}-${k}`,
    email: k % 10 === 4 ? null : `member${s}-${k}@example.com`,
  });

  const build = () => {
    const campaigns = [25, 12, 3, 0].map((n, k) => ({
      id: k + 1,
      deduplicate_id: `${k + 1}:${sec(T0 + k * DAY)}`,
      name: `Automation ${k + 1}`,
      description: k % 2 ? 'Onboarding' : '',
      type: k === 3 ? 'segment' : 'event',
      created: sec(T0 + k * DAY),
      updated: sec(T0 + (k + 30) * DAY),
      active: k !== 2,
      state: k === 2 ? 'stopped' : 'running',
      actions: Array.from({ length: Math.min(n, 3) }, (_, i) => ({ type: 'email', id: 100 * (k + 1) + i })),
      first_started: k === 3 ? 0 : sec(T0 + (k + 1) * DAY),
      tags: k % 2 ? ['onboarding'] : null,
      trigger_segment_ids: [1 + k],
      filter_segment_ids: [],
      created_by: 'ExamplePerson',
      n,
    }));
    const actions = {};
    campaigns.forEach((c) => {
      actions[c.id] = Array.from({ length: c.n }, (_, i) => ({
        id: 100 * c.id + i,
        broadcast_id: null,
        deduplicate_id: `${100 * c.id + i}:${sec(T0)}`,
        name: `Step ${i + 1}`,
        layout: '{{ content }}',
        created: sec(T0 + i * HOUR),
        updated: sec(T0 + (i + 1) * HOUR),
        body: `<p>Body ${i}</p>`,
        type: i % 5 === 4 ? 'delay' : 'email',
        sending_state: i % 6 === 5 ? 'draft' : 'automatic',
        language: i % 4 === 1 ? 'fr' : '',
        from: 'Team <team@example.com>',
        from_id: 1,
        reply_to: null,
        reply_to_id: null,
        preprocessor: 'premailer',
        recipient: '{{customer.email}}',
        subject: `Subject ${i}`,
        cc: null,
        bcc: null,
        fake_bcc: false,
        preheader_text: '',
        body_amp: null,
        campaign_id: c.id,
        parent_action_id: i ? 100 * c.id + i - 1 : null,
        headers: '[]',
      }));
      delete c.n; // eslint-disable-line no-param-reassign
    });
    const broadcasts = [1, 2, 3].map((k) => ({ id: k, deduplicate_id: `${k}:${sec(T0)}`, created: sec(T0 + k * DAY), type: 'triggered_broadcast', updated: sec(T0 + k * 2 * DAY), name: `API broadcast ${k}`, active: k !== 3, state: k === 3 ? 'draft' : 'running', actions: [{ id: 900 + k, type: 'email' }], tags: null, first_started: k === 3 ? null : sec(T0 + k * DAY), created_by: 'ExamplePerson' }));
    const segments = MEMBERS.map((_, k) => ({
      id: k + 1,
      deduplicate_id: `${k + 1}:${sec(T0)}`,
      name: k === 0 ? 'All people' : `Segment ${k + 1}`,
      description: `People in segment ${k + 1}`,
      state: 'finished',
      progress: null,
      type: k === 4 ? 'manual' : 'dynamic',
      tags: null,
      created_at: sec(T0 + k * DAY),
      updated_at: sec(T0 + (k + 5) * DAY),
      conditions: k === 4 ? null : { and: [{ event: { id: 12, name: 'plan', type: 'attribute_change', filters: { and: [{ field: 'to', inverse: false, operator: 'eq', value: 'premium' }] } }, inverse: false, times: 1, within: 0 }] },
    }));
    const members = MEMBERS.map((n, s) => Array.from({ length: n }, (_, k) => member(s + 1, k)));
    const transactional = [1, 2, 3, 4].map((k) => ({ id: k, name: ['password reset', 'receipt', 'magic link', 'invite'][k - 1], description: 'Sent from the app', send_to_unsubscribed: true, link_tracking: k !== 3, open_tracking: true, hide_message_body: k === 3, queue_drafts: false, created_at: sec(T0 + k * DAY), updated_at: sec(T0 + k * 3 * DAY) }));
    const senders = Array.from({ length: 6 }, (_, k) => ({ address: `Sender ${k} <sender${k}@example.com>`, auto_generated: k === 0, deduplicate_id: `${4530 + k}:${sec(T0)}`, email: `sender${k}@example.com`, id: 4530 + k, name: `Sender ${k}`, template_type: k === 5 ? 'twilio' : 'email' }));
    const snippets = ['address', 'footer', 'signature', 'legal', 'promo'].map((name, k) => ({ name, value: `<p>${name}</p>`, updated_at: sec(T0 + k * DAY) }));
    // Messages: one an hour, the newest 50 minutes before today began,
    // back 100 days; activities newest first, one every 2 hours back 70 days.
    const messages = Array.from({ length: 2400 }, (_, i) => message(i, TODAY - (i + 1) * HOUR + 10 * 60 * 1000));
    const activities = Array.from({ length: 840 }, (_, i) => activity(i, TODAY - (i + 1) * 2 * HOUR + 5 * 60 * 1000));
    data = { campaigns, actions, broadcasts, segments, members, transactional, senders, snippets, newsletters: Array.from({ length: 230 }, (_, k) => newsletter(k)), messages, activities };
  };
  build();

  const page = (req, key, rows, { max = 100, fixed = null, def = 10 } = {}) => {
    const raw = req.query.get('limit');
    const limit = fixed || (raw ? Number(raw) : def);
    if (!(Number.isInteger(limit) && limit >= 1 && limit <= max)) return fail(400, `limit must be between 1 and ${max}`);
    const offset = offsetOf(req.query.get('start'));
    if (!Number.isInteger(offset) || offset < 0) return fail(400, 'invalid start');
    const out = rows.slice(offset, offset + limit);
    return { json: { [key]: out, next: offset + limit < rows.length ? token(offset + limit) : '' } };
  };

  const handler = (origin) => (req) => {
    if (req.headers.authorization !== `Bearer ${API_KEY}`) return fail(401, 'Unauthorized request');
    if (origin === US) return fail(401, 'Unauthorized request');
    calls += 1;
    if (calls === 6) return fail(429, 'Your request is over the 10-per-second limit.', { 'retry-after': '1' });
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const parts = req.path.replace(/^\/v1\//, '').split('/');
    const [what, id, sub] = parts;
    if (what === 'campaigns' && !id) return { json: { campaigns: data.campaigns } };
    if (what === 'campaigns' && sub === 'actions') {
      const actions = data.actions[id];
      if (!actions) return fail(404, 'campaign not found');
      return page(req, 'actions', actions, { fixed: 10 });
    }
    if (what === 'newsletters' && !id) {
      const rows = req.query.get('sort') === 'desc' ? data.newsletters.slice().reverse() : data.newsletters;
      return page(req, 'newsletters', rows);
    }
    if (what === 'broadcasts' && !id) return { json: { broadcasts: data.broadcasts } };
    if (what === 'segments' && !id) return { json: { segments: data.segments } };
    if (what === 'segments' && sub === 'membership') {
      const members = data.members[Number(id) - 1];
      if (!members) return fail(404, 'segment not found');
      const res = page(req, 'identifiers', members, { max: 30000, def: 1000 });
      if (res.json) Object.assign(res.json, { segment_id: Number(id), ids: res.json.identifiers.map((m) => m.id).filter(Boolean) });
      return res;
    }
    if (what === 'transactional' && !id) return { json: { messages: data.transactional } };
    if (what === 'sender_identities' && !id) return page(req, 'sender_identities', data.senders);
    if (what === 'snippets' && !id) return { json: { snippets: data.snippets } };
    if (what === 'messages' && !id) {
      const now = sec(Date.now());
      const endTs = req.query.has('end_ts') ? Number(req.query.get('end_ts')) : now;
      const startTs = req.query.has('start_ts') ? Number(req.query.get('start_ts')) : endTs - 182 * 86400;
      if (!Number.isInteger(startTs) || !Number.isInteger(endTs) || startTs > endTs) return fail(400, 'invalid start_ts or end_ts');
      if (endTs - startTs > 184 * 86400) return fail(400, 'the time range may be at most 6 months');
      const rows = data.messages.filter((m) => m.created >= startTs && m.created <= endTs).sort((a, b) => b.created - a.created);
      return page(req, 'messages', rows, { max: 1000 });
    }
    if (what === 'activities' && !id) {
      const rows = data.activities.slice().sort((a, b) => b.timestamp - a.timestamp);
      return page(req, 'activities', rows, { max: 100 });
    }
    return fail(404, 'Not Found');
  };

  return {
    apiKey: API_KEY,
    today: TODAY,
    origins: { [US]: handler(US), [EU]: handler(EU) },
    us: handler(US),
    eu: handler(EU),
    // Five new deliveries and one older one opened since; four new
    // activities; a new newsletter; a person joins segment 5.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 5; k += 1) data.messages.push(message(5000 + k, now - (5 - k) * 60 * 1000));
      const older = data.messages[10];
      older.metrics = { ...older.metrics, opened: sec(now - 60 * 1000), clicked: sec(now - 30 * 1000) };
      for (let k = 0; k < 4; k += 1) data.activities.push(activity(9000 + k, now - (4 - k) * 60 * 1000));
      data.newsletters.push(newsletter(230));
      data.members[4].push(member(5, 7));
    },
  };
};

module.exports = { createCustomerioApi, US, EU };
