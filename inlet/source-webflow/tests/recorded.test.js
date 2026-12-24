'use strict';
// End to end against recorded Webflow responses (tests/recorded/webflowApi.js,
// sample data written by hand in the shape of Webflow's Data API v2
// reference, not captured from a real site): check, discover, a first sync of
// every stream into a DuckDB warehouse (with one rate limit answer on the
// way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWebflowApi } = require('./recorded/webflowApi');
const connector = require('../main');

const api = createWebflowApi();
const [s1, s2] = api.sites;
// A token pasted with spaces; two of the three sites, ecommerce on.
const config = { api_token: ` ${api.token} `, site_ids: ` ${s1.id}, ${s2.id} `, start_date: '2025-01-01', include_ecommerce: true };

runRecordedApiSuite({
  name: 'Webflow',
  type: 'source-webflow',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Webflow refused the token \(Request not authorized\)/,
  streams: ['sites', 'pages', 'components', 'collections', 'collection_fields', 'collection_items', 'assets', 'forms', 'form_submissions', 'webhooks', 'products', 'product_skus', 'orders'],
  // Two sites of three. CMS items changed since the start date: 204 of 250
  // blog posts, every author, no category, every article, no tag. Form
  // submissions since the start date: 244 of 260, and all 30.
  first: { sites: 2, pages: 170, components: 17, collections: 5, collection_fields: 24, collection_items: 324, assets: 150, forms: 6, form_submissions: 274, webhooks: 4, products: 38, product_skus: 68, orders: 152 },
  // Full refresh streams again in full (a new page, two assets, an order);
  // CMS items: the one at the saved cursor, two new blog posts, a renamed
  // author, a new article and an old tag edited; form submissions: the one
  // at the saved cursor and four new ones.
  second: { sites: 2, pages: 171, components: 17, collections: 5, collection_fields: 24, collection_items: 6, assets: 152, forms: 6, form_submissions: 5, webhooks: 4, products: 38, product_skus: 68, orders: 153 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'the token, trimmed, on every request');
    assert.equal(await n(`SELECT count(*) AS n FROM raw.sites WHERE id = '${api.sites[2].id}'`), 0, 'the site not chosen is left out');
    assert.equal(requests.filter((r) => r.path.includes(api.sites[2].id)).length, 0, 'and never read');
    const [site] = await warehouse(`SELECT display_name, time_zone, custom_domains->0->>'url' AS domain, locales->'primary'->>'tag' AS tag, typeof(last_published) AS ty FROM raw.sites WHERE id = '${s1.id}'`);
    assert.deepEqual(site, { display_name: 'Acme Marketing', time_zone: 'America/New_York', domain: 'www.acme.example', tag: 'en', ty: 'TIMESTAMP WITH TIME ZONE' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.collection_items'), 328, 'two new blog posts, a new article and the edited tag; the edited author replaced');
    const [item] = await warehouse("SELECT c.slug AS collection, i.name, i.slug, i.is_draft, i.field_data->>'field-2' AS body, i.site_id FROM raw.collection_items i JOIN raw.collections c ON c.id = i.collection_id WHERE i.name = 'blog-posts 97'");
    assert.deepEqual(item, { collection: 'blog-posts', name: 'blog-posts 97', slug: 'blog-posts-97', is_draft: false, body: '<p>Body 97</p>', site_id: s1.id });
    assert.equal(await n("SELECT count(*) AS n FROM raw.collection_items WHERE name = 'authors 7 (renamed)'"), 1, 'the edited author replaced the old row');
    assert.equal(await n("SELECT count(*) AS n FROM raw.collection_items WHERE last_updated < TIMESTAMPTZ '2025-01-01 00:00:00+00' AND name NOT LIKE 'tags%'"), 0, 'nothing older than the start date');
    const [field] = await warehouse("SELECT f.display_name, f.type, f.is_required, f.validations->>'maxLength' AS max FROM raw.collection_fields f JOIN raw.collections c ON c.id = f.collection_id WHERE c.slug = 'authors' AND f.slug = 'name'");
    assert.deepEqual(field, { display_name: 'Name', type: 'PlainText', is_required: true, max: '256' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.form_submissions'), 278);
    assert.equal(await n('SELECT count(*) AS n FROM raw.form_submissions WHERE form_id IS NULL'), 5, 'submissions of deleted forms are kept');
    const [sub] = await warehouse(`SELECT f.display_name AS form, s.form_response->>'Email' AS email FROM raw.form_submissions s JOIN raw.forms f ON f.id = s.form_id WHERE s.id = '6d0000000000000000000020'`);
    assert.deepEqual(sub, { form: 'Contact form', email: 'person20@example.com' });

    const [sku] = await warehouse("SELECT p.name AS product, k.sku, k.price_value::INTEGER AS price, k.price_unit, k.sku_values->>'size' AS size FROM raw.product_skus k JOIN raw.products p ON p.id = k.product_id WHERE k.sku = 'SKU-0-5-2'");
    assert.deepEqual(sku, { product: 'Product 5', sku: 'SKU-0-5-2', price: 2100, price_unit: 'USD', size: 'size-2' });
    const [order] = await warehouse("SELECT status, customer_paid_value::INTEGER AS paid, customer_email, purchased_items->0->>'variantSku' AS sku, typeof(accepted_on) AS ty FROM raw.orders WHERE order_id = '000010'");
    assert.deepEqual(order, { status: 'fulfilled', paid: 2100, customer_email: 'customer10@example.com', sku: 'SKU-0-10-0', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [page] = await warehouse(`SELECT title, published_path, seo->>'title' AS seo_title FROM raw.pages WHERE site_id = '${s2.id}' AND slug = 'index'`);
    assert.deepEqual(page, { title: 'Home', published_path: '/', seo_title: 'Page 0 | Acme Docs' });

    const pages = requests.filter((r) => r.path === `/v2/sites/${s1.id}/pages`);
    assert.deepEqual(pages.slice(0, 3).map((r) => [r.query.get('offset'), r.query.get('limit')]), [['0', '100'], ['100', '100'], ['100', '100']], 'offset paging, the rate-limited page asked for again');
    assert.ok(requests.filter((r) => /\/collections\/[^/]+\/items$/.test(r.path)).every((r) => r.query.get('limit') === '100'));
  },
});
