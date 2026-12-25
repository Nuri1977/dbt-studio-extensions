'use strict';
// Recorded Kajabi Public API v1 for the tests, written by hand in the shape of
// Kajabi's API reference (developers.kajabi.com); NOT captured from a real
// account. Every name in it is made up; amounts are in cents.
//
// Sign-in: POST /v1/oauth/token with client_id, client_secret and
// grant_type=client_credentials gives a bearer token. Answers are JSON:API
// ({ data: [{ id, type, attributes, relationships }], links: { next } }),
// paged with page[number] and page[size], and filter[site_id] keeps one
// site. Errors are { errors: [{ title, detail }] }; one 429 on the way.

const ORIGIN = 'https://api.kajabi.com';
const CLIENT_ID = 'kajabi_recorded_client';
const CLIENT_SECRET = 'kajabi_recorded_secret';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createKajabiApi = () => {
  let calls = 0;
  let issued = 0;
  const T0 = Date.UTC(2026, 0, 1);
  const rel = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { data: Array.isArray(v) ? v.map((id) => ({ id, type: k })) : v && { id: v, type: `${k}s` } }]));
  const res = (type, id, attributes, relationships = {}) => ({ id, type, attributes, relationships: rel(relationships) });
  const sites = ['site-1', 'site-2'].map((id, k) => res('sites', id, { title: `School ${k}`, url: `https://school${k}.example`, subdomain: `school${k}`, currency: 'USD', time_zone: 'UTC', created_at: iso(T0), updated_at: iso(T0 + HOUR) }));
  const products = Array.from({ length: 6 }, (_, k) => res('products', `prod-${k}`, { title: `Product ${k}`, description: null, status: 'ready', product_type_name: k % 2 ? 'Course' : 'Community', publish_status: 'published', thumbnail_url: null, members_aggregate_count: 10 * k, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) }, { site: sites[k % 2].id }));
  const offers = Array.from({ length: 4 }, (_, k) => res('offers', `off-${k}`, { title: `Offer ${k}`, description: null, internal_title: `o${k}`, price_in_cents: 4900 + k * 1000, currency: 'USD', payment_type: k === 3 ? 'subscription' : 'single', subscription: k === 3, recurring_offer: k === 3, token: `tok${k}`, checkout_url: `https://school.example/offers/tok${k}/checkout`, created_at: iso(T0), updated_at: iso(T0) }, { site: sites[k % 2].id, products: [`prod-${k}`, `prod-${k + 2}`] }));
  const customer = (k) => res('customers', `cus-${k}`, { name: `Learner ${k}`, email: `learner${k}@mail.example`, avatar: null, external_user_id: null, public_bio: null, public_location: null, net_revenue: 4900, sign_in_count: k % 7, last_request_at: iso(T0 + k * HOUR), bounced_at: null, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) }, { site: sites[k % 2].id, contact: `con-${k}` });
  const customers = Array.from({ length: 250 }, (_, k) => customer(k));
  const purchases = Array.from({ length: 120 }, (_, k) => res('purchases', `pur-${k}`, { amount_in_cents: 4900, currency: 'USD', payment_type: 'single', multipay_payments_made: null, coupon_code: k % 10 ? null : 'NEWYEAR', source: 'checkout', referrer: null, quantity: 1, deactivated_at: null, deactivation_reason: null, effective_start_at: iso(T0 + k * HOUR), created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) }, { site: sites[k % 2].id, customer: `cus-${k}`, offer: offers[k % 4].id }));
  const contacts = Array.from({ length: 60 }, (_, k) => res('contacts', `con-${k}`, { name: `Learner ${k}`, email: `learner${k}@mail.example`, phone_number: null, business_number: null, address_line_1: null, address_city: 'Skopje', address_state: null, address_country: 'MK', address_zip: null, subscribed: k % 5 !== 0, external_user_id: null, created_at: iso(T0), updated_at: iso(T0) }, { site: sites[k % 2].id, tags: k % 3 ? [] : ['tag-vip'] }));
  const tables = { '/v1/sites': sites, '/v1/products': products, '/v1/offers': offers, '/v1/customers': customers, '/v1/purchases': purchases, '/v1/contacts': contacts };

  const handler = (req) => {
    if (req.path === '/v1/oauth/token') {
      const b = req.body || {};
      if (req.method !== 'POST' || b.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type' } };
      if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed due to unknown client.' } };
      issued += 1;
      return { json: { access_token: `kajabi_access_${issued}`, token_type: 'Bearer', expires_in: 7200 } };
    }
    if (!/^Bearer kajabi_access_\d+$/.test(req.headers.authorization || '')) return { status: 401, json: { errors: [{ status: '401', title: 'Unauthorized', detail: 'The access token is invalid' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ title: 'Too many requests' }] } };
    const rows = tables[req.path];
    if (!rows) return { status: 404, json: { errors: [{ title: 'Not found' }] } };
    const site = req.query.get('filter[site_id]');
    const kept = site ? rows.filter((r) => r.relationships.site && r.relationships.site.data.id === site) : rows;
    const page = Number(req.query.get('page[number]') || 1);
    const size = Number(req.query.get('page[size]') || 25);
    const next = page * size < kept.length ? `${ORIGIN}${req.path}?page[number]=${page + 1}&page[size]=${size}${site ? `&filter[site_id]=${site}` : ''}` : null;
    return { json: { data: kept.slice((page - 1) * size, page * size), links: { self: `${ORIGIN}${req.path}`, next }, meta: { total_count: kept.length, total_pages: Math.ceil(kept.length / size), current_page: page } } };
  };

  return { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, handler, advance: () => { customers.push(customer(250)); customers.push(customer(251)); } };
};

module.exports = { createKajabiApi, ORIGIN };
