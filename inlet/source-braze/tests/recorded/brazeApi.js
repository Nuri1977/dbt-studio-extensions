'use strict';
// Recorded Braze REST API for the tests, written by hand from Braze's own API
// reference (braze.com/docs/api), in the shape it documents. NOT captured from
// a real workspace: every record here is sample data made up for the tests.
//
// https://rest.iad-01.braze.com (each workspace has its REST endpoint),
// signed in with a REST API key as a bearer token; a wrong key is a 401
// { message: 'Invalid API key: ...' }. GET /campaigns/list and
// GET /canvas/list (page from 0, 100 a page, include_archived,
// sort_direction, last_edit.time[gt] as yyyy-MM-ddTHH:mm:ss, after it) answer
// { campaigns | canvases, message }; GET /segments/list pages the same way;
// GET /content_blocks/list and GET /templates/email/list take limit (at most
// 1000) and offset and answer { count, content_blocks | templates }.
// One 429 on the way.

const ORIGIN = 'https://rest.iad-01.braze.com';
const KEY = 'recorded-braze-rest-key-0000-000000000001';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const at = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');
const id = (prefix, k) => `${prefix}${String(k).padStart(8, '0')}-0000-4000-8000-000000000000`;

const createBrazeApi = () => {
  let data;
  let calls = 0;
  // Campaign k last edited 2 hours after campaign k-1 from 5 days before the
  // start date (60 of 230 older); Canvas k a day apart from 10 days before
  // (10 of 40 older).
  const campaign = (k, t = T0 - 5 * DAY + k * 2 * HOUR) => ({ id: id('c', k), last_edited: at(t), name: `Campaign ${k}`, is_api_campaign: k % 4 === 0, tags: k % 3 ? ['promo'] : [] });
  const canvas = (k, t = T0 - 10 * DAY + k * DAY) => ({ id: id('v', k), last_edited: at(t), name: `Onboarding ${k}`, tags: ['lifecycle'] });
  const build = () => {
    data = {
      campaigns: Array.from({ length: 230 }, (_, k) => campaign(k)),
      canvases: Array.from({ length: 40 }, (_, k) => canvas(k)),
      segments: Array.from({ length: 12 }, (_, k) => ({ id: id('s', k), name: `Segment ${k}`, analytics_tracking_enabled: k % 2 === 0, tags: [] })),
      content_blocks: Array.from({ length: 15 }, (_, k) => ({ content_block_id: id('b', k), name: `footer_${k}`, content_type: k % 3 ? 'html' : 'text', liquid_tag: `{{content_blocks.\${footer_${k}}}}`, inclusion_count: k, created_at: at(T0 - 100 * DAY), last_edited: at(T0 - k * DAY), tags: [] })),
      templates: Array.from({ length: 9 }, (_, k) => ({ email_template_id: id('t', k), template_name: `Receipt ${k}`, created_at: at(T0 - 50 * DAY), updated_at: at(T0 - k * DAY), tags: k ? [] : ['transactional'] })),
    };
  };
  build();

  const byPage = (req, rows, key) => {
    const page = Number(req.query.get('page') ?? 0);
    if (!(page >= 0)) return { status: 400, json: { message: 'Invalid page' } };
    let out = rows;
    const gt = req.query.get('last_edit.time[gt]');
    if (gt) {
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(gt)) return { status: 400, json: { message: 'last_edit.time[gt] must be yyyy-MM-ddTHH:mm:ss' } };
      out = out.filter((r) => Date.parse(r.last_edited) > Date.parse(`${gt}Z`));
    }
    if (key !== 'segments') out = out.slice().sort((a, b) => Date.parse(a.last_edited) - Date.parse(b.last_edited));
    return { json: { [key]: out.slice(page * 100, page * 100 + 100), message: 'success' } };
  };
  const byOffset = (req, rows, key) => {
    const limit = Number(req.query.get('limit') ?? 100);
    const offset = Number(req.query.get('offset') ?? 0);
    if (!(limit >= 1 && limit <= 1000)) return { status: 400, json: { message: 'limit must be 1 to 1000' } };
    return { json: { count: rows.length, [key]: rows.slice(offset, offset + limit), message: 'success' } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { message: 'Invalid API key: wrong' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    const p = req.path.replace(/\/+$/, '');
    if (p === '/campaigns/list') return byPage(req, data.campaigns, 'campaigns');
    if (p === '/canvas/list') return byPage(req, data.canvases, 'canvases');
    if (p === '/segments/list') return byPage(req, data.segments, 'segments');
    if (p === '/content_blocks/list') return byOffset(req, data.content_blocks, 'content_blocks');
    if (p === '/templates/email/list') return byOffset(req, data.templates, 'templates');
    return { status: 404, json: { message: 'Not found' } };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Two new campaigns and campaign 150 renamed; a new Canvas and segment.
    advance: () => {
      const now = Date.now();
      data.campaigns.push(campaign(230, now - 120000), campaign(231, now - 60000));
      Object.assign(data.campaigns[150], { name: 'Campaign 150 (v2)', last_edited: at(now - 30000) });
      data.canvases.push(canvas(40, now - 60000));
      data.segments.push({ id: id('s', 12), name: 'Segment 12', analytics_tracking_enabled: true, tags: ['new'] });
    },
  };
};

module.exports = { createBrazeApi, ORIGIN };
