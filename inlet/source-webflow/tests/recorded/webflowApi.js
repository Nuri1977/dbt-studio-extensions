'use strict';
// Recorded Webflow Data API v2 for the tests, written by hand from Webflow's
// own API reference (developers.webflow.com/data/reference), in the shape it
// documents. NOT captured from a real site: every record here is sample data
// made up for the tests, and the token is a placeholder.
//
// https://api.webflow.com/v2, signed in with "Authorization: Bearer <token>";
// a wrong token answers 401 { code: "not_authorized", message: "Request not
// authorized" }. GET /sites ({ sites }, no paging). Per site, with offset and
// limit (at most 100) and { <list>, pagination: { limit, offset, total } }:
// /pages, /components, /assets, /forms, /form_submissions
// ({ formSubmissions }), /webhooks, /products ({ items: [{ product, skus }] })
// and /orders. /sites/:id/collections ({ collections }, no paging);
// /collections/:id (the collection with its fields); /collections/:id/items
// (offset and limit; items with fieldData). One 429 with Retry-After on the
// way. Three sites; the tests pick two of them.

const ORIGIN = 'https://api.webflow.com';
const TOKEN = 'recorded-webflow-site-token-not-a-real-one-0000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => new Date(t).toISOString();
const hex = (prefix, k) => `${prefix}${String(k).padStart(24 - prefix.length, '0')}`;
const SITES = [
  { id: hex('64a1', 1), name: 'Acme Marketing', short: 'acme-marketing' },
  { id: hex('64a1', 2), name: 'Acme Docs', short: 'acme-docs' },
  { id: hex('64a1', 3), name: 'Old Landing Page', short: 'old-landing' },
];
// Collections per site: [slug, items, base of lastUpdated, step, field count].
const COLLECTIONS = {
  0: [['blog-posts', 250, '2024-10-01T12:00:00Z', 2 * DAY, 8], ['authors', 80, '2025-03-01T12:00:00Z', DAY, 5], ['categories', 15, '2023-06-01T12:00:00Z', DAY, 3]],
  1: [['articles', 40, '2025-06-01T12:00:00Z', 3 * DAY, 6], ['tags', 5, '2024-01-01T12:00:00Z', DAY, 2]],
  2: [['old-news', 10, '2022-01-01T12:00:00Z', DAY, 2]],
};
const FIELD_TYPES = ['PlainText', 'PlainText', 'RichText', 'Image', 'DateTime', 'Reference', 'Switch', 'Number'];
const COUNTS = { pages: [130, 40, 3], components: [12, 5, 1], assets: [120, 30, 2], forms: [4, 2, 1], submissions: [260, 30, 2], webhooks: [3, 1, 0], products: [30, 8, 0], orders: [140, 12, 0] };

const createWebflowApi = () => {
  let data;
  let limited = false;

  const page = (s, k, t) => ({
    id: hex(`65${s}0`, k),
    siteId: SITES[s].id,
    title: k === 0 ? 'Home' : `Page ${k}`,
    slug: k === 0 ? 'index' : `page-${k}`,
    parentId: k > 10 && k % 10 === 1 ? hex(`65${s}0`, 1) : null,
    collectionId: k === 2 ? hex(`66${s}0`, 0) : null,
    createdOn: iso(t - 30 * DAY),
    lastUpdated: iso(t),
    archived: k % 25 === 24,
    draft: k % 17 === 16,
    canBranch: true,
    isBranch: false,
    isMembersOnly: false,
    seo: { title: `Page ${k} | ${SITES[s].name}`, description: `About page ${k}` },
    openGraph: { title: `Page ${k}`, titleCopied: true, description: null, descriptionCopied: true },
    localeId: null,
    publishedPath: k === 0 ? '/' : `/page-${k}`,
  });
  const component = (s, k) => ({ id: `comp-${s}-${k}`, name: k === 0 ? 'Navbar' : `Component ${k}`, group: k % 2 ? 'Sections' : 'Elements', description: k % 3 ? null : 'Used on every page', readonly: k === 1 });
  const collectionId = (s, c) => hex(`66${s}0`, c);
  const collection = (s, c, [slug]) => ({ id: collectionId(s, c), displayName: slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' '), singularName: slug.replace(/s$/, ''), slug, createdOn: '2023-01-01T00:00:00.000Z', lastUpdated: '2025-01-15T00:00:00.000Z' });
  const fields = (s, c, n) => Array.from({ length: n }, (_, f) => ({
    id: hex(`67${s}${c}`, f),
    isEditable: true,
    isRequired: f < 2,
    type: FIELD_TYPES[f],
    slug: f === 0 ? 'name' : f === 1 ? 'slug' : `field-${f}`,
    displayName: f === 0 ? 'Name' : f === 1 ? 'Slug' : `Field ${f}`,
    helpText: f === 2 ? 'The body' : null,
    validations: f === 0 ? { maxLength: 256 } : null,
  }));
  const item = (s, c, k, t) => ({
    id: hex(`68${s}${c}`, k),
    cmsLocaleId: hex('69aa', s),
    lastPublished: k % 9 === 8 ? null : iso(t - HOUR),
    lastUpdated: iso(t),
    createdOn: iso(t - 10 * DAY),
    isArchived: k % 31 === 30,
    isDraft: k % 9 === 8,
    fieldData: { name: `${COLLECTIONS[s][c][0]} ${k}`, slug: `${COLLECTIONS[s][c][0]}-${k}`, 'field-2': `<p>Body ${k}</p>`, 'field-4': iso(t) },
  });
  const asset = (s, k, t) => ({
    id: hex(`6a${s}0`, k),
    contentType: k % 4 === 3 ? 'application/pdf' : 'image/png',
    size: 1000 + k * 37,
    siteId: SITES[s].id,
    hostedUrl: `https://cdn.example.com/${SITES[s].short}/asset-${k}.png`,
    originalFileName: `asset-${k}.png`,
    displayName: `asset-${k}.png`,
    lastUpdated: iso(t),
    createdOn: iso(t - DAY),
    variants: k % 4 === 3 ? [] : [{ hostedUrl: `https://cdn.example.com/${SITES[s].short}/asset-${k}-p-500.png`, originalFileName: `asset-${k}-p-500.png`, displayName: `asset-${k}-p-500.png`, format: 'png', width: 500, height: 300, quality: 100 }],
    altText: k % 2 ? `Picture ${k}` : null,
  });
  const formId = (s, k) => hex(`6b${s}0`, k);
  const form = (s, k) => ({
    displayName: k === 0 ? 'Contact form' : `Form ${k}`,
    createdOn: '2024-06-01T00:00:00.000Z',
    lastUpdated: '2025-02-01T00:00:00.000Z',
    fields: [{ [`field-${k}-a`]: { displayName: 'Email', type: 'Email', placeholder: 'you@example.com', userVisible: true } }, { [`field-${k}-b`]: { displayName: 'Message', type: 'Plain', placeholder: null, userVisible: true } }],
    responseSettings: { redirectUrl: '', redirectMethod: 'GET', redirectAction: null, sendEmailConfirmation: true },
    id: formId(s, k),
    siteId: SITES[s].id,
    siteDomainId: hex(`6c${s}0`, 0),
    pageId: hex(`65${s}0`, k + 1),
    pageName: `Page ${k + 1}`,
    formElementId: `elem-${s}-${k}`,
    workspaceId: 'ws0000000000000000000001',
  });
  const submission = (s, k, t) => {
    const f = k % COUNTS.forms[s];
    const deleted = k % 50 === 49;
    return {
      id: hex(`6d${s}0`, k),
      displayName: deleted ? 'Removed form' : form(s, f).displayName,
      siteId: SITES[s].id,
      workspaceId: 'ws0000000000000000000001',
      dateSubmitted: iso(t),
      formResponse: { Email: `person${k}@example.com`, Message: `Hello ${k}` },
      localeId: null,
      ...(deleted ? {} : { formId: formId(s, f), formElementId: `elem-${s}-${f}` }),
    };
  };
  const webhook = (s, k) => ({ id: hex(`6e${s}0`, k), triggerType: ['form_submission', 'site_publish', 'collection_item_changed'][k % 3], url: `https://hooks.example.com/webflow/${k}`, workspaceId: 'ws0000000000000000000001', siteId: SITES[s].id, filter: k === 0 ? { name: 'Contact form' } : null, lastTriggered: k === 2 ? null : '2025-11-01T10:00:00.000Z', createdOn: '2025-01-10T00:00:00.000Z' });
  const product = (s, k) => {
    const id = hex(`6f${s}0`, k);
    const n = s === 0 ? 1 + (k % 3) : 1;
    const skus = Array.from({ length: n }, (_, j) => ({
      id: hex(`70${s}${j}`, k),
      cmsLocaleId: hex('69aa', s),
      lastPublished: '2025-05-01T00:00:00.000Z',
      lastUpdated: '2025-05-01T00:00:00.000Z',
      createdOn: '2025-04-01T00:00:00.000Z',
      fieldData: { name: `Product ${k} ${['S', 'M', 'L'][j]}`, slug: `product-${k}-${j}`, price: { value: 1500 + k * 100 + j * 50, unit: 'USD', currency: 'USD' }, 'sku-values': n > 1 ? { size: `size-${j}` } : {}, 'compare-at-price': k % 5 === 0 ? { value: 2500, unit: 'USD' } : null, 'ec-sku-billing-method': 'one-time', sku: `SKU-${s}-${k}-${j}` },
    }));
    return {
      product: { id, cmsLocaleId: hex('69aa', s), lastPublished: '2025-05-01T00:00:00.000Z', lastUpdated: '2025-05-01T00:00:00.000Z', createdOn: '2025-04-01T00:00:00.000Z', isArchived: false, isDraft: k % 10 === 9, fieldData: { name: `Product ${k}`, slug: `product-${k}`, description: `A product ${k}`, shippable: k % 4 !== 3, 'tax-category': 'standard-taxable', 'default-sku': skus[0].id, 'ec-product-type': k % 4 === 3 ? 'c599e43b1a1c34d5a323aedf75d3adf6' : 'ff42fee0113744f693a764e3431a9cc2' } },
      skus,
    };
  };
  const order = (s, k, t) => ({
    orderId: `${s}${String(k).padStart(5, '0')}`,
    status: ['fulfilled', 'unfulfilled', 'pending', 'refunded', 'disputed'][k % 5],
    comment: '',
    orderComment: k % 7 === 0 ? 'Gift wrap please' : '',
    acceptedOn: iso(t),
    fulfilledOn: k % 5 === 0 ? iso(t + DAY) : null,
    refundedOn: k % 5 === 3 ? iso(t + 2 * DAY) : null,
    disputedOn: k % 5 === 4 ? iso(t + 3 * DAY) : null,
    customerPaid: { unit: 'USD', value: 2000 + k * 10, string: `$ ${(20 + k / 10).toFixed(2)} USD` },
    netAmount: { unit: 'USD', value: 1900 + k * 10, string: '' },
    customerInfo: { fullName: `Customer ${k}`, email: `customer${k}@example.com` },
    shippingAddress: { type: 'shipping', addressee: `Customer ${k}`, line1: `${k} Main St`, city: 'Springfield', country: 'US', postalCode: '00000' },
    billingAddress: { type: 'billing', addressee: `Customer ${k}`, line1: `${k} Main St`, city: 'Springfield', country: 'US', postalCode: '00000' },
    shippingProvider: k % 5 === 0 ? 'USPS' : null,
    shippingTracking: k % 5 === 0 ? `TRACK${k}` : null,
    purchasedItems: [{ count: 1 + (k % 2), rowTotal: { unit: 'USD', value: 2000 + k * 10 }, productId: hex(`6f${s}0`, k % COUNTS.products[s]), productName: `Product ${k % COUNTS.products[s]}`, variantSku: `SKU-${s}-${k % COUNTS.products[s]}-0` }],
    purchasedItemsCount: 1 + (k % 2),
    paymentProcessor: k % 3 === 0 ? 'paypal' : 'stripe',
    totals: { subtotal: { unit: 'USD', value: 1800 + k * 10 }, extras: [], total: { unit: 'USD', value: 2000 + k * 10 } },
    customData: [],
    metadata: { isBuyNow: false },
    isCustomerDeleted: k === 3,
    isShippingRequired: true,
  });

  const build = () => {
    const now = Date.now();
    const d = { sites: SITES.map((s, i) => ({ id: s.id, workspaceId: 'ws0000000000000000000001', createdOn: '2023-01-01T00:00:00.000Z', displayName: s.name, shortName: s.short, lastPublished: '2025-11-30T10:00:00.000Z', lastUpdated: '2025-11-30T09:00:00.000Z', previewUrl: `https://screenshots.example.com/${s.short}.png`, timeZone: i === 1 ? 'Europe/Berlin' : 'America/New_York', parentFolderId: null, customDomains: i === 0 ? [{ id: 'dom-1', url: 'www.acme.example', lastPublished: '2025-11-30T10:00:00.000Z' }] : [], locales: { primary: { id: hex('69aa', i), cmsLocaleId: hex('69aa', i), enabled: true, displayName: 'English', redirect: true, subdirectory: '', tag: 'en' }, secondary: [] }, dataCollectionEnabled: true, dataCollectionType: 'always' })) };
    for (const key of ['pages', 'components', 'assets', 'forms', 'submissions', 'webhooks', 'products', 'orders', 'collections']) d[key] = {};
    SITES.forEach((site, s) => {
      d.pages[s] = Array.from({ length: COUNTS.pages[s] }, (_, k) => page(s, k, now - (k + 1) * HOUR));
      d.components[s] = Array.from({ length: COUNTS.components[s] }, (_, k) => component(s, k));
      d.assets[s] = Array.from({ length: COUNTS.assets[s] }, (_, k) => asset(s, k, now - (k + 1) * DAY));
      d.forms[s] = Array.from({ length: COUNTS.forms[s] }, (_, k) => form(s, k));
      const subBase = s === 0 ? Date.parse('2024-12-01T09:00:00Z') : Date.parse('2025-08-01T09:00:00Z');
      d.submissions[s] = Array.from({ length: COUNTS.submissions[s] }, (_, k) => submission(s, k, subBase + k * (s === 0 ? 2 * DAY : DAY)));
      d.webhooks[s] = Array.from({ length: COUNTS.webhooks[s] }, (_, k) => webhook(s, k));
      d.products[s] = Array.from({ length: COUNTS.products[s] }, (_, k) => product(s, k));
      d.orders[s] = Array.from({ length: COUNTS.orders[s] }, (_, k) => order(s, k, Date.parse('2025-02-01T15:00:00Z') + k * DAY));
      d.collections[s] = COLLECTIONS[s].map((def, c) => ({ ...collection(s, c, def), fields: fields(s, c, def[4]), items: Array.from({ length: def[1] }, (_, k) => item(s, c, k, Date.parse(def[2]) + k * def[3])) }));
    });
    return d;
  };

  const intParam = (req, name, dflt) => {
    if (!req.query.has(name)) return dflt;
    const v = Number(req.query.get(name));
    return Number.isInteger(v) && v >= 0 ? v : null;
  };
  const paged = (req, key, rows) => {
    const offset = intParam(req, 'offset', 0);
    const limit = intParam(req, 'limit', 100);
    if (offset === null || !limit || limit > 100) return { status: 400, json: { code: 'validation_error', message: 'Validation Error', details: [{ param: 'limit', description: 'must be between 1 and 100' }] } };
    return { json: { [key]: rows.slice(offset, offset + limit), pagination: { limit, offset, total: rows.length } } };
  };
  const notFound = () => ({ status: 404, json: { code: 'resource_not_found', message: 'Requested resource not found' } });

  const handler = (req) => {
    if (!data) data = build();
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { code: 'not_authorized', message: 'Request not authorized' } };
    const p = req.path;
    if (p === '/v2/sites') return { json: { sites: data.sites } };
    let m = p.match(/^\/v2\/sites\/([^/]+)\/([a-z_]+)$/);
    if (m) {
      const s = SITES.findIndex((x) => x.id === m[1]);
      if (s < 0) return notFound();
      const what = m[2];
      if (what === 'pages' && s === 0 && req.query.get('offset') === '100' && !limited) {
        limited = true;
        return { status: 429, headers: { 'retry-after': '1', 'x-ratelimit-remaining': '0' }, json: { code: 'too_many_requests', message: 'Too many requests' } };
      }
      if (what === 'collections') return { json: { collections: data.collections[s].map(({ fields: f, items, ...c }) => c) } };
      const lists = { pages: ['pages', data.pages], components: ['components', data.components], assets: ['assets', data.assets], forms: ['forms', data.forms], form_submissions: ['formSubmissions', data.submissions], webhooks: ['webhooks', data.webhooks], products: ['items', data.products], orders: ['orders', data.orders] };
      if (!lists[what]) return notFound();
      return paged(req, lists[what][0], lists[what][1][s]);
    }
    m = p.match(/^\/v2\/collections\/([^/]+)(\/items)?$/);
    if (m) {
      for (const cols of Object.values(data.collections)) {
        const c = cols.find((x) => x.id === m[1]);
        if (!c) continue; // eslint-disable-line no-continue
        if (m[2]) return paged(req, 'items', c.items);
        const { items, ...rest } = c;
        return { json: rest };
      }
      return notFound();
    }
    return notFound();
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    sites: SITES,
    handler,
    data: () => data,
    // Two new blog posts, an author and an old tag edited, a new article; a
    // new page and asset; four new form submissions; a new order.
    advance: () => {
      if (!data) data = build();
      const now = Date.now();
      const [blog, authors] = data.collections[0];
      blog.items.push(item(0, 0, 250, now - HOUR), item(0, 0, 251, now - 2 * HOUR));
      authors.items[7] = { ...authors.items[7], lastUpdated: iso(now - 30 * MINUTE), fieldData: { ...authors.items[7].fieldData, name: 'authors 7 (renamed)' } };
      const [articles, tags] = data.collections[1];
      articles.items.push(item(1, 0, 40, now - 2 * HOUR));
      tags.items[2] = { ...tags.items[2], lastUpdated: iso(now - 10 * MINUTE) };
      data.pages[1].push(page(1, 40, now - 5 * MINUTE));
      data.assets[0].push(asset(0, 120, now - HOUR), asset(0, 121, now - 2 * HOUR));
      for (let k = 0; k < 3; k += 1) data.submissions[0].push(submission(0, 260 + k, now - (k + 1) * 10 * MINUTE));
      data.submissions[1].push(submission(1, 30, now - 20 * MINUTE));
      data.orders[0].push(order(0, 140, now - HOUR));
    },
  };
};

module.exports = { createWebflowApi, ORIGIN };
