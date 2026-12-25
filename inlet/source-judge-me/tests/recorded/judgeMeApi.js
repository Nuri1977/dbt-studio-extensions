'use strict';
// Recorded Judge.me API (v1) for the tests, written by hand in the shape of
// Judge.me's API documentation (judge.me/api/docs); NOT captured from a real
// shop. Every name in it is made up.
//
// Every call takes api_token and shop_domain as query parameters. Reviews and
// products take per_page (at most 100) and page and answer
// { current_page, per_page, reviews | products }; they have no date filter.
// /shops/info answers { shop }. Errors are { error }; one 429 on the way.

const ORIGIN = 'https://judge.me';
const SHOP = 'recorded-shop.myshopify.com';
const TOKEN = 'jm-recorded-private-token';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createJudgeMeApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const review = (k, t) => ({ id: 70000 + k, title: `Lovely ${k}`, body: 'Would buy again.', rating: 1 + (k % 5), product_external_id: String(800 + (k % 30)), product_title: `Product ${k % 30}`, product_handle: `product-${k % 30}`, reviewer: { id: 300 + k, external_id: null, email: `r${k}@mail.example`, name: `Reviewer ${k}`, phone: null, accepts_marketing: false, unsubscribed_at: null, tags: null }, source: 'web', curated: k % 9 ? 'ok' : 'spam', published: k % 9 !== 0, hidden: false, verified: 'buyer', featured: k === 2, has_published_pictures: false, has_published_videos: false, pictures: [], ip_address: '203.0.113.9', created_at: iso(MIDNIGHT - (249 - k) * 6 * HOUR), updated_at: iso(t) });
  // 250 reviews, one changed every 6 hours over the last 62 days, newest first.
  const reviews = Array.from({ length: 250 }, (_, k) => review(k, MIDNIGHT - (249 - k) * 6 * HOUR + HOUR));
  const products = Array.from({ length: 30 }, (_, k) => ({ id: 1200 + k, external_id: String(800 + k), handle: `product-${k}`, title: `Product ${k}`, product_type: 'Shirts', vendor: 'Acme', image_url: null, in_store: true, created_at: iso(MIDNIGHT - 300 * DAY), updated_at: iso(MIDNIGHT - 30 * DAY) }));
  const shop = { id: 42, name: 'Recorded Shop', domain: SHOP, email: 'owner@shop.example', owner: 'Owner', platform: 'shopify', plan: 'awesome', timezone: 'America/New_York', created_at: iso(MIDNIGHT - 700 * DAY) };

  const paged = (req, key, rows) => {
    const size = Number(req.query.get('per_page') || 10);
    if (size > 100) return { status: 422, json: { error: 'per_page must be 100 or less' } };
    const page = Number(req.query.get('page') || 1);
    const sorted = [...rows].sort((a, b) => b.id - a.id);
    return { json: { current_page: page, per_page: size, [key]: sorted.slice((page - 1) * size, page * size) } };
  };

  const handler = (req) => {
    if (req.query.get('api_token') !== TOKEN) return { status: 401, json: { error: 'Invalid API token' } };
    if (req.query.get('shop_domain') !== SHOP) return { status: 404, json: { error: 'Shop not found' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    if (req.path === '/api/v1/reviews') return paged(req, 'reviews', reviews);
    if (req.path === '/api/v1/products') return paged(req, 'products', products);
    if (req.path === '/api/v1/shops/info') return { json: { shop } };
    return { status: 404, json: { error: 'Not found' } };
  };

  return {
    shop: SHOP,
    token: TOKEN,
    handler,
    // A review is curated today and a new one comes in.
    advance: () => {
      reviews[5] = review(5, MIDNIGHT + 2 * HOUR);
      reviews.push(review(250, MIDNIGHT + 3 * HOUR));
    },
  };
};

module.exports = { createJudgeMeApi, ORIGIN };
