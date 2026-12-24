'use strict';
// Recorded SparkPost API (v1) for the tests, written by hand from SparkPost's
// own API reference (developers.sparkpost.com/api), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// https://api.sparkpost.com/api/v1, signed in with the API key as the
// Authorization header; a wrong key is a 401 { errors: [{ message }] }.
// GET /events/message searches message events: from (YYYY-MM-DDTHH:MM, no
// earlier than 10 days ago, default 24 hours ago), per_page up to 10,000,
// cursor; it answers { results, total_count, links: { next } } with next the
// path of the next page. GET /suppression-list pages the same way.
// Templates, sending domains and recipient lists answer { results }.
// One 429 on the way.

const ORIGIN = 'https://api.sparkpost.com';
const KEY = 'recordedsparkpostkey0000000000000000001';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const TYPES = ['injection', 'delivery', 'open', 'click', 'bounce', 'delivery', 'initial_open', 'spam_complaint'];
const err = (status, message, description) => ({ status, json: { errors: [{ message, ...(description ? { description } : {}) }] } });

const createSparkpostApi = () => {
  let data;
  let calls = 0;
  const base = Date.now();
  // Event k: one every 10 minutes from 12 days ago (and 5 minutes past the
  // mark), the last about 5 hours ago; SparkPost serves the last 10 days, so
  // the first 288 of 1,700 are out of reach.
  const event = (k, at = base - 12 * DAY + 5 * MINUTE + k * 10 * MINUTE) => ({
    event_id: `9235692769381${String(k).padStart(4, '0')}`,
    type: TYPES[k % 8],
    timestamp: new Date(at).toISOString(),
    message_id: `0001.000${k}`,
    transmission_id: `3022364230213${String(Math.floor(k / 4)).padStart(4, '0')}`,
    campaign_id: k % 2 ? 'holiday-sale' : 'receipts',
    template_id: k % 2 ? 'holiday-sale-v2' : 'receipt',
    subaccount_id: k % 5 === 0 ? 7 : undefined,
    rcpt_to: `customer${k % 400}@example.com`,
    friendly_from: 'shop@example.com',
    subject: `Order ${k}`,
    sending_ip: '127.0.0.1',
    ip_pool: 'default',
    bounce_class: TYPES[k % 8] === 'bounce' ? '10' : undefined,
    reason: TYPES[k % 8] === 'bounce' ? '550 5.1.1 user unknown' : undefined,
    error_code: TYPES[k % 8] === 'bounce' ? '550' : undefined,
    target_link_url: TYPES[k % 8] === 'click' ? 'https://shop.example.com/sale' : undefined,
    user_agent: ['open', 'click', 'initial_open'].includes(TYPES[k % 8]) ? 'Mozilla/5.0' : undefined,
    geo_ip: TYPES[k % 8] === 'click' ? { country: 'MK', city: 'Skopje', latitude: 42, longitude: 21.4 } : undefined,
    rcpt_meta: { order: k },
    rcpt_tags: k % 3 ? ['web'] : [],
  });
  const build = () => {
    data = {
      events: Array.from({ length: 1700 }, (_, k) => event(k)),
      templates: Array.from({ length: 5 }, (_, k) => ({ id: `tpl-${k}`, name: `Template ${k}`, description: '', published: k !== 4, has_draft: k === 4, has_published: k !== 4, shared_with_subaccounts: false, last_update_time: '2024-12-01T10:00:00+00:00', last_use: k ? '2024-12-20T10:00:00+00:00' : null })),
      domains: ['example.com', 'mail.example.com', 'news.example.com'].map((domain, k) => ({ domain, tracking_domain: k ? `click.${domain}` : undefined, status: { ownership_verified: k !== 2, spf_status: 'valid', abuse_at_status: 'unverified', dkim_status: k === 2 ? 'unverified' : 'valid', cname_status: 'unverified', mx_status: 'unverified', compliance_status: k === 2 ? 'pending' : 'valid', postmaster_at_status: 'unverified', verification_mailbox_status: 'unverified' }, shared_with_subaccounts: false, is_default_bounce_domain: k === 0 })),
      lists: Array.from({ length: 3 }, (_, k) => ({ id: `list-${k}`, name: `List ${k}`, description: 'Customers', attributes: { owner: 'marketing' }, total_accepted_recipients: 100 * (k + 1) })),
      suppressions: Array.from({ length: 12500 }, (_, k) => ({ recipient: `bounced${Math.floor(k / 2)}@example.com`, type: k % 2 ? 'non_transactional' : 'transactional', source: ['Bounce Rule', 'Spam Complaint', 'List Unsubscribe', 'Manually Added'][k % 4], description: '550: this mailbox is unavailable', list_id: null, created: '2024-11-01T10:00:00+00:00', updated: '2024-11-01T10:00:00+00:00' })),
    };
  };
  build();

  // A cursor is the offset of the next page.
  const page = (req, rows, path) => {
    const per = Number(req.query.get('per_page') ?? 1000);
    if (!(per >= 1 && per <= 10000)) return err(400, 'per_page must be between 1 and 10000');
    const cursor = req.query.get('cursor');
    const offset = !cursor || cursor === 'initial' ? 0 : Number(cursor);
    const results = rows.slice(offset, offset + per);
    const params = new URLSearchParams(req.query);
    params.set('cursor', String(offset + per));
    const next = offset + per < rows.length ? `${path}?${params}` : undefined;
    return { json: { results, total_count: rows.length, links: next ? { next } : {} } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== KEY) return err(401, 'Unauthorized.');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests' }] } };
    const p = req.path.replace(/\/+$/, '');
    if (p === '/api/v1/events/message') {
      const now = Date.now();
      let from = now - DAY;
      if (req.query.get('from')) {
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(req.query.get('from'))) return err(400, 'Invalid parameter', 'from must be YYYY-MM-DDTHH:MM');
        from = Date.parse(`${req.query.get('from')}Z`);
        if (from < now - 10 * DAY) return err(400, 'Invalid parameter', 'from must be within the last 10 days');
      }
      const rows = data.events.filter((e) => Date.parse(e.timestamp) >= from).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      return page(req, rows, p);
    }
    if (p === '/api/v1/suppression-list') return page(req, data.suppressions, p);
    if (p === '/api/v1/templates') return { json: { results: data.templates } };
    if (p === '/api/v1/sending-domains') return { json: { results: data.domains } };
    if (p === '/api/v1/recipient-lists') return { json: { results: data.lists } };
    return err(404, 'Resource could not be found');
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Four new events, a new template and a new suppression.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 4; k += 1) data.events.push(event(1700 + k, now - (4 - k) * MINUTE));
      data.templates.push({ ...data.templates[0], id: 'tpl-5', name: 'Template 5' });
      data.suppressions.push({ ...data.suppressions[0], recipient: 'new@example.com' });
    },
  };
};

module.exports = { createSparkpostApi, ORIGIN };
