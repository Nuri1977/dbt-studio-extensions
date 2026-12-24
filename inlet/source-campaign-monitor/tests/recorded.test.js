'use strict';
// End to end against recorded Campaign Monitor API responses
// (tests/recorded/campaignMonitorApi.js, written by hand from Campaign
// Monitor's API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCampaignMonitorApi, ORIGIN } = require('./recorded/campaignMonitorApi');
const connector = require('../main');

const api = createCampaignMonitorApi();
const config = { api_key: ` ${api.apiKey} `, start_date: '2025-01-01', campaign_activity_days: 60 };

runRecordedApiSuite({
  name: 'Campaign Monitor',
  type: 'source-campaign-monitor',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Campaign Monitor refused the API key \(Invalid API Key \(code 100\)\)\. Copy it again/,
  streams: ['clients', 'lists', 'segments', 'templates', 'campaigns', 'campaign_summaries', 'campaign_opens', 'campaign_clicks', 'campaign_bounces', 'subscribers', 'unsubscribed_subscribers', 'suppression_list'],
  // Campaigns sent since the start date (5 of the first client's are
  // older); their summaries, opens (one campaign opened 1,100 times, so two
  // pages), clicks and bounces; subscribers who became active since the start
  // date (720 of the first list's 2,300 and 14 of the third list's 80 are
  // older, three pages in all), unsubscribes since the day before; the rest
  // whole.
  first: { clients: 2, lists: 3, segments: 3, templates: 4, campaigns: 35, campaign_summaries: 35, campaign_opens: 2260, campaign_clicks: 150, campaign_bounces: 35, subscribers: 1796, unsubscribed_subscribers: 52, suppression_list: 28 },
  // In each incremental stream, the record at the saved cursor (read again)
  // and the new ones: a new campaign; 15 opens of it and 5 late opens of the
  // latest older campaign; 4 clicks and a bounce of the new campaign; three
  // new trial users; one more unsubscribe. Summaries and the suppression
  // list are read whole (one new campaign, one new address).
  second: { clients: 2, lists: 3, segments: 3, templates: 4, campaigns: 2, campaign_summaries: 36, campaign_opens: 21, campaign_clicks: 5, campaign_bounces: 2, subscribers: 4, unsubscribed_subscribers: 2, suppression_list: 29 },
  after: async ({ n, warehouse, requests }) => {
    const [a, b] = api.clients;
    const [c] = await warehouse(`SELECT name, time_zone, primary_contact_email FROM raw.clients WHERE client_id = '${b.id}'`);
    assert.deepEqual(c, { name: 'Second Client', time_zone: '(GMT+10:00) Canberra, Melbourne, Sydney', primary_contact_email: 'ana@b200.example.com' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaigns'), 36);
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaigns WHERE sent_date < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing sent before the start date');
    const [camp] = await warehouse(`SELECT client_id, subject, total_recipients::INTEGER AS recipients, json_array_length(tags)::INTEGER AS tags, strftime(sent_date AT TIME ZONE 'UTC', '%Y-%m-%d %H:%M:%S') AS sent, typeof(sent_date) AS ty FROM raw.campaigns WHERE campaign_id = 'ca1${'0'.repeat(27)}12'`);
    assert.deepEqual(camp, { client_id: a.id, subject: 'Newsletter 12', recipients: 1084, tags: 2, sent: '2025-01-22 09:00:00', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [sum] = await warehouse(`SELECT total_opened::INTEGER AS opened, unique_opened::INTEGER AS uniq, clicks::INTEGER AS clicks, bounced::INTEGER AS bounced FROM raw.campaign_summaries WHERE campaign_id = 'ca1${'0'.repeat(27)}10'`);
    assert.deepEqual(sum, { opened: 1100, uniq: 1100, clicks: 6, bounced: 1 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_opens'), 2280, 'the open at the cursor is kept once');
    assert.equal(await n(`SELECT count(*) AS n FROM raw.campaign_opens WHERE campaign_id = 'ca1${'0'.repeat(27)}10'`), 1100);
    const [open] = await warehouse("SELECT city, country_code, latitude::DOUBLE AS lat FROM raw.campaign_opens WHERE email_address = 'late0@l100.example.com'");
    assert.deepEqual(open, { city: 'Skopje', country_code: 'MK', lat: 41.9981 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaign_clicks WHERE url LIKE 'https://example.com/new/%'"), 4);
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaign_bounces WHERE bounce_type = 'Hard'"), 24);
    assert.equal(await n('SELECT count(*) AS n FROM raw.subscribers'), 1799);
    const [s] = await warehouse("SELECT name, mobile_number, consent_to_track, custom_fields->>'$[0].Value' AS plan, strftime(date AT TIME ZONE 'UTC', '%Y-%m-%d %H:%M:%S') AS d FROM raw.subscribers WHERE email_address = 's721@l100.example.com'");
    assert.deepEqual(s, { name: 'Subscriber 721', mobile_number: null, consent_to_track: 'No', plan: 'Pro', d: '2025-01-01 00:20:30' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.unsubscribed_subscribers WHERE state = 'Unsubscribed'"), 53);
    assert.equal(await n(`SELECT count(*) AS n FROM raw.suppression_list WHERE client_id = '${a.id}'`), 26);
    // Requests: Basic sign-in with the key and the password "x"; the clients'
    // details asked for; campaigns from the start date, oldest first; page
    // numbers; report dates to the minute; subscriber dates a day early.
    const basic = `Basic ${Buffer.from(`${api.apiKey}:x`).toString('base64')}`;
    assert.deepEqual(requests.filter((r) => r.headers.authorization !== basic).map((r) => r.headers.authorization), [`Basic ${Buffer.from('wrong:x').toString('base64')}`]);
    assert.ok(requests.some((r) => r.path === `/api/v3.3/clients/${b.id}.json`));
    const camps = requests.filter((r) => r.path === `/api/v3.3/clients/${a.id}/campaigns.json`);
    assert.ok(camps.every((r) => r.query.get('orderdirection') === 'asc' && r.query.get('pagesize') === '1000'));
    assert.equal(camps[0].query.get('sentFromDate'), '2025-01-01');
    assert.match(camps[camps.length - 1].query.get('sentFromDate'), /^20\d\d-\d\d-\d\d$/);
    const active = requests.filter((r) => r.path === `/api/v3.3/lists/${'l1'}${'0'.repeat(29)}1/active.json`);
    assert.deepEqual(active.map((r) => [r.query.get('page'), r.query.get('date')]).slice(0, 2), [['1', '2024-12-31'], ['2', '2024-12-31']], 'two pages, from the day before the start date');
    assert.ok(active.every((r) => r.query.get('orderfield') === 'date' && r.query.get('includetrackingpreference') === 'true'));
    const opens = requests.filter((r) => r.path === `/api/v3.3/campaigns/ca1${'0'.repeat(27)}10/opens.json`);
    assert.deepEqual(opens.slice(0, 2).map((r) => [r.query.get('page'), r.query.get('date'), r.query.get('orderfield')]), [['1', '2025-01-01 00:00', 'date'], ['2', '2025-01-01 00:00', 'date']]);
    const lastOpens = requests.filter((r) => /\/opens\.json$/.test(r.path)).pop();
    assert.equal(lastOpens.query.get('date'), '2025-03-14 14:00', 'the saved cursor, to the minute');
    const secondOpens = requests.filter((r) => /\/opens\.json$/.test(r.path) && r.query.get('date') === '2025-03-14 14:00');
    assert.equal(secondOpens.length, 29, 'the incremental sync asks only about the 29 of 36 campaigns sent within 60 days before the cursor');
  },
});
