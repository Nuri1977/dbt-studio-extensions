'use strict';
// Recorded beehiiv API v2 for the tests, written by hand in the shape of
// beehiiv's API reference (developers.beehiiv.com); NOT captured from a real
// publication. Every name in it is made up; times are seconds since 1970.
//
// Bearer API key. Subscriptions page with limit and cursor ({ data, has_more,
// next_cursor }); the other lists with limit and page ({ data, page,
// total_pages }). Errors are { errors: [{ message }] }; one 429 on the way.

const ORIGIN = 'https://api.beehiiv.com';
const KEY = 'beehiiv_recorded_key';
const PUB = 'pub_00000000-0000-0000-0000-00000000abcd';
const S = (t) => Math.floor(t / 1000);

const createBeehiivApi = () => {
  let calls = 0;
  const T0 = Date.UTC(2026, 3, 1);
  const sub = (k) => ({ id: `sub_${k}`, email: `reader${k}@mail.example`, status: k % 13 === 0 ? 'inactive' : 'active', created: S(T0 + k * 3600000), subscription_tier: k % 10 === 0 ? 'premium' : 'free', subscription_premium_tier_names: k % 10 === 0 ? ['Supporter'] : [], utm_source: 'twitter', utm_medium: 'social', utm_channel: 'website', utm_campaign: '', referring_site: '', referral_code: `R${k}`, custom_fields: [{ name: 'City', kind: 'string', value: 'Ohrid' }] });
  const subs = Array.from({ length: 210 }, (_, k) => sub(k));
  const posts = Array.from({ length: 12 }, (_, k) => ({ id: `post_${k}`, title: `Issue ${k}`, subtitle: 'Weekly', slug: `issue-${k}`, status: k === 11 ? 'draft' : 'confirmed', audience: k % 4 ? 'free' : 'premium', platform: 'both', authors: ['Editor'], content_tags: ['news'], web_url: `https://news.example/p/issue-${k}`, thumbnail_url: null, split_test: false, hidden_from_feed: false, stats: { email: { recipients: 200, opens: 90 } }, created: S(T0 + k * 7 * 86400000), publish_date: k === 11 ? null : S(T0 + k * 7 * 86400000 + 3600000), displayed_date: null }));
  const segments = [0, 1].map((k) => ({ id: `seg_${k}`, name: `Segment ${k}`, type: 'dynamic', status: 'completed', active: true, total_results: 40 + k, last_calculated: S(T0) }));
  const fields = [{ id: 'cf_1', kind: 'string', display: 'City', created: S(T0) }];

  const paged = (rows, q) => {
    const page = Number(q.get('page') || 1);
    const limit = Number(q.get('limit') || 10);
    return { json: { data: rows.slice((page - 1) * limit, page * limit), limit, page, total_results: rows.length, total_pages: Math.max(1, Math.ceil(rows.length / limit)) } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { status: 401, statusText: 'Unauthorized', errors: [{ message: 'Your API key is invalid.', code: 'unauthorized' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests' }] } };
    const base = `/v2/publications/${PUB}`;
    if (!req.path.startsWith(base)) return { status: 404, json: { errors: [{ message: 'Publication not found' }] } };
    const p = req.path.slice(base.length);
    const q = req.query;
    if (p === '') return { json: { data: { id: PUB, name: 'The Weekly Byte' } } };
    if (p === '/subscriptions') {
      const from = q.get('cursor') ? Number(q.get('cursor')) : 0;
      const limit = Number(q.get('limit') || 10);
      const more = from + limit < subs.length;
      return { json: { data: subs.slice(from, from + limit), limit, has_more: more, next_cursor: more ? String(from + limit) : null } };
    }
    const rows = { '/posts': posts, '/segments': segments, '/custom_fields': fields }[p];
    if (rows) return paged(rows, q);
    return { status: 404, json: { errors: [{ message: 'Not found' }] } };
  };

  return { key: KEY, pub: PUB, handler, advance: () => { subs.push(sub(210)); } };
};

module.exports = { createBeehiivApi, ORIGIN };
