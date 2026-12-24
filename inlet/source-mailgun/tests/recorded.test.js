'use strict';
// End to end against recorded Mailgun responses (tests/recorded/mailgunApi.js,
// sample data written by hand in the shape of Mailgun's API documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMailgunApi, ORIGIN, DOMAINS } = require('./recorded/mailgunApi');
const connector = require('../main');

const DAY = 86400000;
const api = createMailgunApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
// The EU region; two of the three domains; 30 days back.
const config = { api_key: ` ${api.key} `, region: 'eu', domains: `${DOMAINS[0]}, NEWS.acme.example`, start_date: day(Date.now() - 30 * DAY) };

runRecordedApiSuite({
  name: 'Mailgun',
  type: 'source-mailgun',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Mailgun \(api\.eu\.mailgun\.net\) refused the API key \(Invalid private key\)/,
  streams: ['domains', 'events', 'bounces', 'unsubscribes', 'complaints', 'mailing_lists'],
  // Two domains; 1,420 events of the first in the last 30 days and all 250
  // of the second (300 to a page); 1,050 bounces over two pages; 45
  // unsubscribes, 7 complaints, 3 mailing lists.
  first: { domains: 2, events: 1670, bounces: 1050, unsubscribes: 45, complaints: 7, mailing_lists: 3 },
  // Events from 30 minutes before the newest one read (one cursor for the
  // stream, so the first domain's newest and the one before it) and the
  // four new ones; the rest read whole.
  second: { domains: 2, events: 6, bounces: 1051, unsubscribes: 45, complaints: 7, mailing_lists: 3 },
  after: async ({ n, warehouse, requests }) => {
    const auth = `Basic ${Buffer.from(`api:${api.key}`).toString('base64')}`;
    assert.ok(requests.every((r) => r.headers.authorization === auth || r.headers.authorization === `Basic ${Buffer.from('api:wrong').toString('base64')}`), 'the key, trimmed, on every request');
    const ev = requests.filter((r) => r.path === `/v3/${DOMAINS[0]}/events`);
    assert.equal(ev[0].query.get('begin'), String(Date.parse(config.start_date) / 1000), 'from the start date');
    assert.ok(ev.every((r) => r.query.get('ascending') === 'yes' && r.query.get('limit') === '300'));
    assert.ok(!requests.some((r) => r.path.includes(DOMAINS[2])), 'the third domain is not read');
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 1674);
    assert.equal(await n('SELECT count(DISTINCT domain) AS n FROM raw.bounces'), 1);
    const [e] = await warehouse("SELECT domain, event, severity, delivery_status_code::INTEGER AS delivery_status_code, subject, typeof(timestamp) AS ty FROM raw.events WHERE id = 'ev-0-01805'");
    assert.deepEqual(e, { domain: DOMAINS[0], event: 'failed', severity: 'permanent', delivery_status_code: 550, subject: 'Newsletter 5', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [d] = await warehouse(`SELECT state, type, require_tls, created_at FROM raw.domains WHERE id = 'dom0'`);
    assert.equal(d.state, 'active');
    assert.equal(d.require_tls, true);
    assert.equal(new Date(d.created_at).toISOString(), '2024-03-01T10:00:00.000Z', 'RFC 2822 dates read');
  },
});
