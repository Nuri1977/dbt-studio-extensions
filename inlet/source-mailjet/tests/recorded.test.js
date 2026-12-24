'use strict';
// End to end against recorded Mailjet responses (tests/recorded/mailjetApi.js,
// sample data written by hand in the shape of Mailjet's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMailjetApi } = require('./recorded/mailjetApi');
const connector = require('../main');

const api = createMailjetApi();
const config = { api_key: ` ${api.key}`, secret_key: `${api.secret} `, api_host: 'api.mailjet.com', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Mailjet',
  type: 'source-mailjet',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, secret_key: 'wrong' },
  badMessage: /Mailjet refused the API key and secret key \(API key authentication/,
  streams: ['messages', 'campaigns', 'contacts', 'contact_lists', 'senders'],
  // 2,308 of 2,500 messages arrived on or after the start date.
  first: { messages: 2308, campaigns: 40, contacts: 1250, contact_lists: 6, senders: 4 },
  // Messages: the one at the saved ArrivedAt, read again, and the nine new.
  second: { messages: 10, campaigns: 41, contacts: 1251, contact_lists: 6, senders: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 2317);
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE arrived_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    const [m] = await warehouse('SELECT status, state_permanent, campaign_id::INTEGER AS c, subject, spamassassin_score AS s, is_text_part_included AS txt FROM raw.messages WHERE id = 1152921504600199');
    assert.deepEqual(m, { status: 'bounce', state_permanent: true, c: 7039, subject: 'Your order #199 has shipped', s: 0.4, txt: false });
    const [c] = await warehouse('SELECT list_id::INTEGER AS l, custom_value, typeof(send_start_at) AS ty FROM raw.campaigns WHERE id = 7005');
    assert.deepEqual(c, { l: 305, custom_value: 'promo-5', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts WHERE is_excluded_from_campaigns'), 26, 'the new contact is a copy of an excluded one');
    const [s] = await warehouse('SELECT email_type, is_default_sender, dns_id::INTEGER AS dns FROM raw.senders WHERE id = 100');
    assert.deepEqual(s, { email_type: 'transactional', is_default_sender: true, dns: 55 });
    const msgs = requests.filter((r) => r.path === '/v3/REST/message');
    assert.equal(msgs[0].query.get('FromTS'), String(Date.parse('2025-01-01T00:00:00Z') / 1000));
    assert.ok(msgs.every((r) => r.query.get('Limit') === '1000' && r.query.get('Sort') === 'ArrivedAt' && r.query.get('ShowSubject') === 'true'));
    assert.deepEqual(requests.filter((r) => r.path === '/v3/REST/contact').map((r) => r.query.get('Offset')).slice(0, 2), ['0', '1000']);
  },
});
