'use strict';
// Recorded Contentful Content Delivery API for the tests, written by hand
// from Contentful's own API reference (contentful.com/developers/docs/
// references/content-delivery-api), in the shape it documents. NOT captured
// from a real space: every record here is sample data made up for the tests,
// and the token is a placeholder.
//
// https://cdn.eu.contentful.com (here the EU data residency host), signed in
// with "Authorization: Bearer <token>"; a wrong token answers 401 { sys:
// { type: "Error", id: "AccessTokenInvalid" }, message }, an unknown space or
// environment 404 { sys: { id: "NotFound" } }. GET /spaces/:space (the space,
// with its locales). Under /spaces/:space/environments/:env: /locales,
// /content_types and /tags with skip and limit (at most 1000) in { sys:
// { type: "Array" }, total, skip, limit, items }; /entries and /assets with
// cursor=true: the first request carries the filters (sys.updatedAt[gte],
// order, locale, include), which are then locked into the pageNext token of
// pages.next (a path from the host), and the answer has no total or skip;
// fields in the asked locale (the default when none is asked), or keyed by
// locale with locale=*. /taxonomy/concepts
// pages by pages.next too, without cursor=true (its reference documents
// limit, pageNext, pagePrev, order and conceptScheme only). One 429 on
// the way (RateLimitExceeded, with X-Contentful-RateLimit-Reset).

const ORIGIN = 'https://cdn.eu.contentful.com';
const TOKEN = 'recorded-contentful-delivery-token-not-real-000';
const SPACE = 'rec0rdedsp4c';
const ENV = 'staging';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LOCALES = [
  { code: 'en-US', name: 'English (United States)', default: true, fallbackCode: null },
  { code: 'de-DE', name: 'German (Germany)', default: false, fallbackCode: 'en-US' },
  { code: 'fr-FR', name: 'French (France)', default: false, fallbackCode: 'en-US' },
];
const TYPES = [
  { id: 'blogPost', name: 'Blog post', displayField: 'title', fields: [['title', 'Symbol', true, true], ['slug', 'Symbol', true, false], ['body', 'RichText', false, true], ['author', 'Link', false, false, 'Entry'], ['heroImage', 'Link', false, false, 'Asset'], ['categories', 'Array', false, false]] },
  { id: 'author', name: 'Author', displayField: 'name', fields: [['name', 'Symbol', true, false], ['bio', 'Text', false, true], ['photo', 'Link', false, false, 'Asset'], ['twitter', 'Symbol', false, false]] },
  { id: 'category', name: 'Category', displayField: 'title', fields: [['title', 'Symbol', true, true], ['order', 'Integer', false, false]] },
  { id: 'landingPage', name: 'Landing page', displayField: 'headline', fields: [['headline', 'Symbol', true, true], ['slug', 'Symbol', true, false], ['sections', 'Array', false, false], ['seo', 'Object', false, false], ['publishDate', 'Date', false, false]] },
];
const COUNTS = { entries: 1250, assets: 340, tags: 25, concepts: 130 };
const ENTRY_BASE = Date.parse('2024-07-01T06:00:00Z');
const ASSET_BASE = Date.parse('2024-11-01T06:00:00Z');

const iso = (t) => new Date(t).toISOString();
const link = (linkType, id) => ({ sys: { type: 'Link', linkType, id } });
const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const decode = (t) => JSON.parse(Buffer.from(t, 'base64url').toString());
const error = (status, id, message, extra = {}) => ({ status, json: { sys: { type: 'Error', id }, message, requestId: 'rec-req-0001', ...extra } });

const createContentfulApi = () => {
  let data;
  let limited = false;

  const sysOf = (type, id, created, updated, revision) => ({ space: link('Space', SPACE), id, type, createdAt: iso(created), updatedAt: iso(updated), environment: link('Environment', ENV), revision });
  // Field values per locale; a field that is not localized has one value.
  const entry = (k, updated, revision = 1) => {
    const type = TYPES[k % TYPES.length];
    const word = { 'en-US': 'Post', 'de-DE': 'Beitrag', 'fr-FR': 'Article' };
    const values = {};
    for (const code of LOCALES.map((l) => l.code)) {
      const v = {};
      if (type.id === 'blogPost') Object.assign(v, { title: `${word[code]} ${k}`, slug: `post-${k}`, body: { nodeType: 'document', data: {}, content: [{ nodeType: 'paragraph', data: {}, content: [{ nodeType: 'text', value: `Text ${k}`, marks: [], data: {} }] }] }, author: link('Entry', `entry-${(k + 1) % COUNTS.entries}`), heroImage: link('Asset', `asset-${k % COUNTS.assets}`), categories: [link('Entry', `entry-${(k + 2) % COUNTS.entries}`)] });
      if (type.id === 'author') Object.assign(v, { name: `Author ${k}`, bio: `${word[code]} bio ${k}`, twitter: k % 3 ? `@author${k}` : undefined });
      if (type.id === 'category') Object.assign(v, { title: `${word[code]} category ${k}`, order: k % 10 });
      if (type.id === 'landingPage') Object.assign(v, { headline: `${word[code]} landing ${k}`, slug: `landing-${k}`, sections: [], seo: { noindex: k % 2 === 0 }, publishDate: iso(updated).slice(0, 10) });
      values[code] = JSON.parse(JSON.stringify(v));
    }
    return {
      metadata: { tags: k % 5 === 0 ? [link('Tag', `tag${k % COUNTS.tags}`)] : [], concepts: k % 7 === 0 ? [{ sys: { type: 'Link', linkType: 'TaxonomyConcept', id: `concept${k % COUNTS.concepts}` } }] : [] },
      sys: { ...sysOf('Entry', `entry-${k}`, updated - 30 * DAY, updated, revision), contentType: link('ContentType', type.id) },
      values,
    };
  };
  const asset = (k, updated) => {
    const values = {};
    for (const { code } of LOCALES) values[code] = { title: `${code === 'de-DE' ? 'Bild' : 'Picture'} ${k}`, description: k % 3 ? `About picture ${k}` : undefined, file: { url: `//images.ctfassets.example/${SPACE}/asset-${k}.jpg`, details: { size: 20000 + k * 13, image: { width: 1600, height: 900 } }, fileName: `asset-${k}.jpg`, contentType: 'image/jpeg' } };
    for (const code of Object.keys(values)) values[code] = JSON.parse(JSON.stringify(values[code]));
    return { metadata: { tags: k % 4 === 0 ? [link('Tag', `tag${k % COUNTS.tags}`)] : [], concepts: [] }, sys: sysOf('Asset', `asset-${k}`, updated - DAY, updated, 1), values };
  };
  const tag = (k) => ({ name: `Tag ${k}`, sys: { id: `tag${k}`, type: 'Tag', visibility: 'public', createdAt: '2024-05-01T00:00:00.000Z', updatedAt: '2024-05-02T00:00:00.000Z', environment: link('Environment', ENV), space: link('Space', SPACE), version: 1 + (k % 3) } });
  const concept = (k) => ({
    sys: { id: `concept${k}`, type: 'TaxonomyConcept', createdAt: '2025-02-01T00:00:00.000Z', updatedAt: '2025-03-01T00:00:00.000Z', version: 1 },
    prefLabel: { 'en-US': `Concept ${k}` },
    altLabels: { 'en-US': k % 2 ? [`Alt ${k}`] : [] },
    hiddenLabels: { 'en-US': [] },
    definition: { 'en-US': k % 3 ? '' : `Definition of concept ${k}` },
    notations: k % 4 ? [] : [`C-${k}`],
    broader: k >= 10 ? [{ sys: { id: `concept${k % 10}`, linkType: 'TaxonomyConcept', type: 'Link' } }] : [],
    related: [],
    conceptSchemes: [{ sys: { id: k % 2 ? 'schemeTopics' : 'schemeRegions', linkType: 'TaxonomyConceptScheme', type: 'Link' } }],
    uri: null,
  });

  const build = () => ({
    types: TYPES.map((t) => ({
      sys: { ...sysOf('ContentType', t.id, Date.parse('2024-01-10T00:00:00Z'), Date.parse('2024-06-10T00:00:00Z'), 3) },
      displayField: t.displayField,
      name: t.name,
      description: `The ${t.name.toLowerCase()} type`,
      fields: t.fields.map(([id, type, required, localized, linkType]) => ({ id, name: id[0].toUpperCase() + id.slice(1), type, localized, required, disabled: false, omitted: false, validations: id === 'slug' ? [{ unique: true }] : [], ...(linkType ? { linkType } : {}), ...(type === 'Array' ? { items: { type: 'Link', linkType: 'Entry', validations: [] } } : {}) })),
    })),
    entries: Array.from({ length: COUNTS.entries }, (_, k) => entry(k, ENTRY_BASE + k * 12 * HOUR)),
    assets: Array.from({ length: COUNTS.assets }, (_, k) => asset(k, ASSET_BASE + k * DAY)),
    tags: Array.from({ length: COUNTS.tags }, (_, k) => tag(k)),
    concepts: Array.from({ length: COUNTS.concepts }, (_, k) => concept(k)),
  });

  // An entry or asset as the API gives it in one locale, or in every locale.
  const localized = (item, locale) => {
    const { values, ...rest } = item;
    if (locale === '*') {
      const fields = {};
      for (const [code, v] of Object.entries(values)) for (const [k, x] of Object.entries(v)) (fields[k] = fields[k] || {})[code] = x;
      return { ...rest, fields };
    }
    return { ...rest, sys: { ...rest.sys, locale }, fields: values[locale] };
  };

  const collection = (req, items) => {
    const skip = req.query.has('skip') ? Number(req.query.get('skip')) : 0;
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 100;
    if (!Number.isInteger(skip) || skip < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) return error(400, 'BadRequest', 'The query you sent was invalid. Probably a filter or ordering specification is not applicable to the type of a field.', { details: { errors: [{ name: 'size', path: ['limit'] }] } });
    return { json: { sys: { type: 'Array' }, total: items.length, skip, limit, items: items.slice(skip, skip + limit) } };
  };

  // Cursor paging: the first request's filters are locked into the token.
  const cursorPage = (req, kind, rows, base, needsCursor = true) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return error(400, 'BadRequest', 'The query you sent was invalid.');
    let q;
    if (req.query.has('pageNext')) q = decode(req.query.get('pageNext'));
    else {
      if (needsCursor && req.query.get('cursor') !== 'true') return error(400, 'BadRequest', 'This recorded API answers entries and assets with cursor=true only.');
      q = { offset: 0, gte: req.query.get('sys.updatedAt[gte]'), order: req.query.get('order'), locale: req.query.get('locale') || 'en-US' };
      if (q.locale !== '*' && !LOCALES.some((l) => l.code === q.locale)) return error(400, 'BadRequest', `Unknown locale: ${q.locale}`);
    }
    let list = rows;
    if (q.gte) {
      const t = Date.parse(q.gte);
      if (!Number.isFinite(t)) return error(400, 'InvalidQuery', 'The query you sent was invalid.');
      list = list.filter((r) => Date.parse(r.sys.updatedAt) >= t);
    }
    if (q.order === 'sys.updatedAt,sys.id') list = list.slice().sort((a, b) => Date.parse(a.sys.updatedAt) - Date.parse(b.sys.updatedAt) || (a.sys.id < b.sys.id ? -1 : 1));
    else list = list.slice().sort((a, b) => Date.parse(b.sys.updatedAt) - Date.parse(a.sys.updatedAt));
    const pageRows = list.slice(q.offset, q.offset + limit);
    const out = { sys: { type: 'Array' }, limit, items: pageRows.map((r) => (r.values ? localized(r, q.locale) : r)), pages: {} };
    if (q.offset + limit < list.length) out.pages.next = `${base}/${kind}?pageNext=${encode({ ...q, offset: q.offset + limit })}`;
    if (q.offset > 0) out.pages.prev = `${base}/${kind}?pagePrev=${encode({ ...q, offset: Math.max(0, q.offset - limit) })}`;
    return { json: out };
  };

  const handler = (req) => {
    if (!data) data = build();
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return error(401, 'AccessTokenInvalid', 'The access token you sent could not be found or is invalid.');
    if (req.path === `/spaces/${SPACE}`) return { json: { sys: { type: 'Space', id: SPACE }, name: 'Recorded marketing site', locales: LOCALES.map((l) => ({ code: l.code, default: l.default, name: l.name, fallback_code: l.fallbackCode })) } };
    const base = `/spaces/${SPACE}/environments/${ENV}`;
    if (!req.path.startsWith(`${base}/`)) return error(404, 'NotFound', 'The resource could not be found.', { details: { type: 'Environment', space: SPACE } });
    const what = req.path.slice(base.length + 1);
    if (what === 'locales') return collection(req, LOCALES.map((l, i) => ({ code: l.code, name: l.name, default: l.default, fallbackCode: l.fallbackCode, sys: { id: `loc${i}`, type: 'Locale', version: 1 } })));
    if (what === 'content_types') return collection(req, data.types);
    if (what === 'tags') return collection(req, data.tags);
    if (what === 'entries') {
      if (req.query.has('pageNext') && !limited) {
        limited = true;
        return { status: 429, headers: { 'x-contentful-ratelimit-reset': '1', 'retry-after': '1' }, json: { sys: { type: 'Error', id: 'RateLimitExceeded' }, message: 'You have exceeded the rate limit of the Organization this Space belongs to by making too many API requests within a short timespan. Please wait a moment before trying the request again.', requestId: 'rec-req-0429' } };
      }
      return cursorPage(req, 'entries', data.entries, base);
    }
    if (what === 'assets') return cursorPage(req, 'assets', data.assets, base);
    if (what === 'taxonomy/concepts') return cursorPage(req, 'taxonomy/concepts', data.concepts, base, false);
    return error(404, 'NotFound', 'The resource could not be found.');
  };

  return {
    token: TOKEN,
    space: SPACE,
    environment: ENV,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Three new entries and one edited; two new assets; a new tag and concept.
    advance: () => {
      if (!data) data = build();
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.entries.push(entry(COUNTS.entries + k, now - (k + 1) * 10 * MINUTE));
      const edited = entry(400, now - 5 * MINUTE, 2);
      edited.values['de-DE'].title = 'Beitrag 400 (neu)';
      data.entries[400] = edited;
      data.assets.push(asset(COUNTS.assets, now - HOUR), asset(COUNTS.assets + 1, now - 2 * HOUR));
      data.tags.push(tag(COUNTS.tags));
      data.concepts.push(concept(COUNTS.concepts));
    },
  };
};

module.exports = { createContentfulApi, ORIGIN };
