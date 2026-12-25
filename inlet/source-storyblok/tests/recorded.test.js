'use strict';
// End to end against recorded Storyblok responses (tests/recorded/storyblokApi.js,
// sample data written by hand in the shape of Storyblok's Management API
// reference, not captured from a real space): check, discover, a first sync of
// every stream into a DuckDB warehouse (with one rate limit answer on the way),
// then an edited story and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createStoryblokApi, ORIGIN } = require('./recorded/storyblokApi');
const connector = require('../main');

const api = createStoryblokApi();
const config = { access_token: ` ${api.token} `, space_id: ` ${api.space} `, region: 'us', start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'Storyblok',
  type: 'source-storyblok',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Storyblok refused the personal access token \(Unauthorized\)/,
  streams: ['stories', 'components', 'assets', 'datasources', 'tags'],
  first: { stories: 450, components: 12, assets: 130, datasources: 1, tags: 2 },
  // The stories changed from a day before the newest one read, and the edited one.
  second: { stories: 5, components: 12, assets: 130, datasources: 1, tags: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/stories') && r.query.get('page') === '5'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.stories'), 450);
    const [r] = await warehouse('SELECT content_type AS c, published AS p, last_author_id::INTEGER AS a FROM raw.stories WHERE id = 400070');
    assert.deepEqual(r, { c: 'page', p: false, a: 77 });
  },
});
