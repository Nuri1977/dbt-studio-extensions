'use strict';
// End to end against recorded Contentful responses
// (tests/recorded/contentfulApi.js, sample data written by hand in the shape
// of Contentful's Content Delivery API reference, not captured from a real
// space): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createContentfulApi } = require('./recorded/contentfulApi');
const connector = require('../main');

const api = createContentfulApi();
// The EU data region, the staging environment, fields in German, taxonomy on;
// a token pasted with spaces.
const config = { space_id: api.space, environment: api.environment, api: 'delivery', access_token: ` ${api.token} `, region: 'eu', locale: 'de-DE', start_date: '2025-01-01', include_taxonomy: true };

runRecordedApiSuite({
  name: 'Contentful',
  type: 'source-contentful',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Contentful refused the access token \(The access token you sent could not be found or is invalid\.\)/,
  streams: ['space', 'locales', 'content_types', 'content_type_fields', 'entries', 'assets', 'tags', 'taxonomy_concepts'],
  // Entries changed since the start date (882 of 1,250, one every 12 hours)
  // and assets (279 of 340, one a day); the rest whole.
  first: { space: 1, locales: 3, content_types: 4, content_type_fields: 17, entries: 882, assets: 279, tags: 25, taxonomy_concepts: 130 },
  // Entries: the one at the saved cursor, three new and one edited; assets:
  // the one at the saved cursor and two new; the rest whole again (a new tag
  // and concept).
  second: { space: 1, locales: 3, content_types: 4, content_type_fields: 17, entries: 5, assets: 3, tags: 26, taxonomy_concepts: 131 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'the token, trimmed, on every request');
    const [space] = await warehouse("SELECT id, name, json_array_length(locales)::INTEGER AS locales FROM raw.space");
    assert.deepEqual(space, { id: api.space, name: 'Recorded marketing site', locales: 3 });
    const [loc] = await warehouse("SELECT name, \"default\", fallback_code FROM raw.locales WHERE code = 'de-DE'");
    assert.deepEqual(loc, { name: 'German (Germany)', default: false, fallback_code: 'en-US' });
    const [ct] = await warehouse("SELECT name, display_field, field_count::INTEGER AS field_count FROM raw.content_types WHERE id = 'blogPost'");
    assert.deepEqual(ct, { name: 'Blog post', display_field: 'title', field_count: 6 });
    const [field] = await warehouse("SELECT type, link_type, localized, required, items->>'linkType' AS items FROM raw.content_type_fields WHERE content_type_id = 'blogPost' AND id = 'categories'");
    assert.deepEqual(field, { type: 'Array', link_type: null, localized: false, required: false, items: 'Entry' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.entries'), 885, 'three new; the edited entry replaced its row');
    const [e] = await warehouse("SELECT content_type_id, locale, revision::INTEGER AS revision, fields->>'title' AS title, fields->'author'->'sys'->>'id' AS author, tag_ids->>0 AS tag, concept_ids->>0 AS concept, typeof(updated_at) AS ty FROM raw.entries WHERE id = 'entry-700'");
    assert.deepEqual(e, { content_type_id: 'blogPost', locale: 'de-DE', revision: 1, title: 'Beitrag 700', author: 'entry-701', tag: 'tag0', concept: 'concept50', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [edited] = await warehouse("SELECT revision::INTEGER AS revision, fields->>'title' AS title FROM raw.entries WHERE id = 'entry-400'");
    assert.deepEqual(edited, { revision: 2, title: 'Beitrag 400 (neu)' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.entries WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing older than the start date');

    assert.equal(await n('SELECT count(*) AS n FROM raw.assets'), 281);
    const [a] = await warehouse("SELECT title, file_name, content_type, url, size::INTEGER AS size, width::INTEGER AS width, tag_ids->>0 AS tag FROM raw.assets WHERE id = 'asset-100'");
    assert.deepEqual(a, { title: 'Bild 100', file_name: 'asset-100.jpg', content_type: 'image/jpeg', url: '//images.ctfassets.example/rec0rdedsp4c/asset-100.jpg', size: 21300, width: 1600, tag: 'tag0' });
    const [c] = await warehouse("SELECT pref_label->>'en-US' AS label, broader_ids->>0 AS broader, concept_scheme_ids->>0 AS scheme FROM raw.taxonomy_concepts WHERE id = 'concept13'");
    assert.deepEqual(c, { label: 'Concept 13', broader: 'concept3', scheme: 'schemeTopics' });

    const entries = requests.filter((r) => r.path.endsWith('/environments/staging/entries'));
    const firsts = entries.filter((r) => r.query.get('cursor') === 'true');
    assert.equal(firsts.length, 2, 'one first request per sync; the rest follow pages.next');
    assert.deepEqual([firsts[0].query.get('sys.updatedAt[gte]'), firsts[0].query.get('order'), firsts[0].query.get('locale'), firsts[0].query.get('include'), firsts[0].query.get('limit')], ['2025-01-01T00:00:00.000Z', 'sys.updatedAt,sys.id', 'de-DE', '0', '200']);
    assert.ok(entries.filter((r) => r.query.get('pageNext')).length >= 5, 'paged with pageNext (one page asked again after a 429)');
    assert.equal(firsts[1].query.get('sys.updatedAt[gte]'), '2026-03-17T18:00:00.000Z', 'the incremental sync starts at the saved cursor');
  },
});
