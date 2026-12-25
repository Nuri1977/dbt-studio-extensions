'use strict';
// Recorded Yotpo API (v1) for the tests, written by hand in the shape of
// Yotpo's API reference (apidocs.yotpo.com); NOT captured from a real store.
// Every name in it is made up.
//
// POST /oauth/token with { client_id: app key, client_secret, grant_type:
// client_credentials } gives a token sent as the utoken query parameter.
// /v1/apps/<app key>/reviews and /products take count (at most 100) and page,
// and answer { reviews | products: [...] }; reviews take since_updated_at
// (ISO time). Errors are { status: { code, message } }; one 429 on the way.

const ORIGIN = 'https://api.yotpo.com';
const APP = 'recordedAppKey123';
const SECRET = 'recorded-secret-key';
const TOKEN = 'yotpo_recorded_utoken';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const fail = (code, message) => ({ status: code, json: { status: { code, message, error_type: 'Error' } } });

const createYotpoApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const review = (k, t) => ({ id: 50000 + k, title: `Review ${k}`, content: 'Fits well.', score: 1 + (k % 5), votes_up: k % 4, votes_down: 0, sentiment: 0.8, sku: `SKU-${k % 30}`, product_title: `Product ${k % 30}`, name: `Reviewer ${k}`, email: `r${k}@mail.example`, reviewer_type: 'verified_buyer', verified_buyer: true, deleted: false, archived: k === 3, user_reference: null, custom_fields: { fit: 'True to size' }, created_at: iso(MIDNIGHT - (149 - k) * 12 * HOUR), updated_at: iso(t) });
  // 150 reviews, one changed every 12 hours over the last 75 days.
  const reviews = Array.from({ length: 150 }, (_, k) => review(k, MIDNIGHT - (149 - k) * 12 * HOUR + HOUR));
  const products = Array.from({ length: 30 }, (_, k) => ({ id: 9100 + k, external_product_id: `SKU-${k}`, name: `Product ${k}`, description: '', product_url: `https://shop.example/p/${k}`, image_url: null, average_score: 4.2, total_reviews: 5, category: { id: 1, name: 'Shirts' }, created_at: iso(MIDNIGHT - 200 * DAY), updated_at: iso(MIDNIGHT - 20 * DAY) }));

  const handler = (req) => {
    if (req.path === '/oauth/token') {
      const b = req.body || {};
      if (req.method !== 'POST' || b.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type' } };
      if (b.client_id !== APP || b.client_secret !== SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
      return { json: { access_token: TOKEN, token_type: 'bearer' } };
    }
    if (req.query.get('utoken') !== TOKEN) return fail(401, 'Invalid token');
    calls += 1;
    if (calls === 3) return { headers: { 'retry-after': '1' }, ...fail(429, 'Too many requests') };
    const m = /^\/v1\/apps\/([^/]+)\/(reviews|products)$/.exec(req.path);
    if (!m || m[1] !== APP) return fail(404, 'Not found');
    const count = Number(req.query.get('count') || 10);
    if (count > 100) return fail(400, 'count must be 100 or less');
    let rows = m[2] === 'reviews' ? reviews : products;
    const since = req.query.get('since_updated_at');
    if (since) {
      if (Number.isNaN(Date.parse(since))) return fail(400, 'since_updated_at is not a date');
      rows = rows.filter((r) => r.updated_at >= iso(Date.parse(since)));
    }
    const page = Number(req.query.get('page') || 1);
    return { json: { status: { code: 200, message: 'OK' }, [m[2]]: rows.slice((page - 1) * count, page * count) } };
  };

  return {
    app: APP,
    secret: SECRET,
    handler,
    // A review is edited today and a new one comes in.
    advance: () => {
      reviews[5] = review(5, MIDNIGHT + 2 * HOUR);
      reviews.push(review(150, MIDNIGHT + 3 * HOUR));
    },
  };
};

module.exports = { createYotpoApi, ORIGIN };
