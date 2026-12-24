'use strict';
// Recorded OneSignal REST API for the tests, written by hand from OneSignal's
// own API reference (documentation.onesignal.com/reference), in the shape it
// documents. NOT captured from a real app: every record here is sample data
// made up for the tests.
//
// https://api.onesignal.com, signed in with an App API key as the
// Authorization header ("Key os_v2_app_..." or, for older keys,
// "Basic ..."); a wrong key is a 403 { errors: [...] }, a malformed app_id
// a 400. GET /notifications?app_id (newest first, limit up to 50, offset),
// GET /templates?app_id (limit up to 50, offset) and
// GET /apps/:app_id/segments (limit up to 300, offset) answer
// { total_count, offset, limit, <list> }; times in queued_at, send_after and
// completed_at are Unix seconds. One 429 on the way.

const ORIGIN = 'https://api.onesignal.com';
const APP_ID = '5eb5a37e-b458-11e3-ac11-000c2940e62c';
const KEY = 'os_v2_app_recordedonesignalkey0000000000000001';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const sec = (t) => Math.floor(t / 1000);
const iso = (t) => new Date(t).toISOString();

const createOnesignalApi = () => {
  let data;
  let calls = 0;
  // Notification k: one every 3 hours from 15 days before the start date, so
  // 120 of 400 are older than 2025-01-01.
  const notification = (k, at = T0 - 15 * DAY + k * 3 * HOUR) => ({
    id: `b98881cc-1e94-4366-bbd9-${String(k).padStart(12, '0')}`,
    app_id: APP_ID,
    name: k % 4 ? null : `Campaign ${k}`,
    queued_at: sec(at),
    send_after: sec(at),
    completed_at: k % 9 ? sec(at + 60000) : null,
    canceled: k % 37 === 0,
    template_id: k % 3 ? null : `tmpl-${k % 60}`,
    successful: 1000 + k,
    failed: k % 10,
    errored: k % 5 ? 0 : 1,
    converted: 50 + (k % 70),
    received: 900 + k,
    remaining: 0,
    included_segments: ['Subscribed Users'],
    excluded_segments: k % 2 ? ['Inactive Users'] : [],
    headings: { en: `Sale ${k}` },
    contents: { en: `Everything ${k % 50}% off today`, de: `Alles ${k % 50}% reduziert` },
    url: k % 3 ? `https://shop.example.com/sale/${k}` : null,
    platform_delivery_stats: { ios: { successful: 400 + k, failed: 0 }, android: { successful: 600, failed: k % 10 } },
  });
  const build = () => {
    data = {
      notifications: Array.from({ length: 400 }, (_, k) => notification(k)),
      templates: Array.from({ length: 60 }, (_, k) => ({ id: `tmpl-${k}`, name: `Template ${k}`, channel: ['push', 'email', 'sms'][k % 3], created_at: iso(T0 - (90 - k) * DAY), updated_at: iso(T0 - (k % 10) * DAY) })),
      segments: Array.from({ length: 8 }, (_, k) => ({ id: `seg-0000-${k}`, name: k === 0 ? 'Subscribed Users' : `Segment ${k}`, app_id: APP_ID, is_active: k !== 7, read_only: k < 2, created_at: iso(T0 - 200 * DAY), updated_at: iso(T0 - k * DAY) })),
    };
  };
  build();

  const list = (req, rows, key, max) => {
    const limit = Number(req.query.get('limit') ?? max);
    const offset = Number(req.query.get('offset') ?? 0);
    if (!(limit >= 1 && limit <= max)) return { status: 400, json: { errors: [`limit must be between 1 and ${max}`] } };
    return { json: { total_count: rows.length, offset, limit, [key]: rows.slice(offset, offset + limit) } };
  };

  const handler = (req) => {
    const auth = req.headers.authorization;
    if (auth !== `Key ${KEY}`) return { status: 403, json: { errors: ['Access denied.  Please include an \'Authorization: ...\' header with a valid API key (https://documentation.onesignal.com/docs/accounts-and-keys#app-api-keys).'] } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: ['API rate limit exceeded'] } };
    const p = req.path.replace(/\/+$/, '');
    const appOf = p === `/apps/${APP_ID}/segments` ? APP_ID : req.query.get('app_id');
    if (!/^[0-9a-f-]{36}$/.test(appOf || '')) return { status: 400, json: { errors: ['app_id not found. You may be missing a Content-Type: application/json header.'] } };
    if (appOf !== APP_ID) return { status: 403, json: { errors: ['Access denied for this app.'] } };
    if (p === '/notifications') return list(req, data.notifications.slice().sort((a, b) => b.queued_at - a.queued_at), 'notifications', 50);
    if (p === '/templates') return list(req, data.templates, 'templates', 50);
    if (p === `/apps/${APP_ID}/segments`) return list(req, data.segments, 'segments', 300);
    return { status: 404, json: { errors: ['Not Found'] } };
  };

  return {
    appId: APP_ID,
    key: KEY,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Three new notifications and a new template.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.notifications.push(notification(400 + k, now - (3 - k) * 60000));
      data.templates.push({ id: 'tmpl-60', name: 'Template 60', channel: 'push', created_at: iso(now), updated_at: iso(now) });
    },
  };
};

module.exports = { createOnesignalApi, ORIGIN };
