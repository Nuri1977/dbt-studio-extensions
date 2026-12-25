'use strict';
// Recorded Podium API v4 for the tests, written by hand in the shape of
// Podium's API reference (docs.podium.com); NOT captured from a real
// organization. Every name in it is made up; amounts are in cents.
//
// Sign-in: POST accounts.podium.com/oauth/token with a refresh token gives a
// bearer access token. Lists take limit and cursor and answer { data,
// metadata: { nextCursor } }. Errors are { code, message }; one 429 on the
// way.

const ORIGIN = 'https://api.podium.com';
const AUTH_ORIGIN = 'https://accounts.podium.com';
const CLIENT_ID = 'podium_recorded_client';
const CLIENT_SECRET = 'podium_recorded_secret';
const REFRESH = 'podium_recorded_refresh';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createPodiumApi = () => {
  let calls = 0;
  let issued = 0;
  const T0 = Date.UTC(2026, 6, 1);
  const locations = [0, 1].map((k) => ({ uid: `loc-${k}`, name: `Shop ${k}`, displayName: `Shop ${k}`, organizationUid: 'org-1', phoneNumber: '+15550100', timezone: 'America/Denver', address: { city: 'Provo', state: 'UT' }, archived: false, createdAt: iso(T0), updatedAt: iso(T0 + HOUR) }));
  const contact = (k) => ({ uid: `con-${k}`, name: `Customer ${k}`, emails: [`c${k}@mail.example`], phoneNumbers: [`+1555010${k % 10}`], locations: [{ uid: locations[k % 2].uid }], tags: k % 4 ? [] : [{ uid: 't1', label: 'VIP' }], attributes: [], createdAt: iso(T0 + k * HOUR), updatedAt: iso(T0 + k * HOUR) });
  const contacts = Array.from({ length: 160 }, (_, k) => contact(k));
  const conversations = Array.from({ length: 70 }, (_, k) => ({ uid: `conv-${k}`, channel: { type: k % 3 ? 'phone' : 'email', identifier: `c${k}@mail.example` }, contact: { uid: `con-${k}` }, location: { uid: locations[k % 2].uid }, assignedUserUid: null, closed: k % 2 === 0, startedAt: iso(T0 + k * HOUR), lastItemAt: iso(T0 + k * HOUR + 600000), createdAt: iso(T0 + k * HOUR), updatedAt: iso(T0 + k * HOUR + 600000) }));
  const reviews = Array.from({ length: 25 }, (_, k) => ({ uid: `rev-${k}`, rating: 3 + (k % 3), body: 'Great service', authorName: `Reviewer ${k}`, site: { name: k % 2 ? 'Google' : 'Facebook' }, location: { uid: locations[k % 2].uid }, reviewUrl: `https://reviews.example/${k}`, response: k % 5 ? null : { body: 'Thank you!' }, publishDate: iso(T0 + k * 24 * HOUR), createdAt: iso(T0 + k * 24 * HOUR), updatedAt: iso(T0 + k * 24 * HOUR) }));
  const invoices = Array.from({ length: 30 }, (_, k) => ({ uid: `inv-${k}`, invoiceNumber: `INV-${1000 + k}`, status: k % 4 ? 'paid' : 'unpaid', amount: 12500 + k * 100, currency: 'USD', customerName: `Customer ${k}`, locationUid: locations[k % 2].uid, lineItems: [{ description: 'Repair', amount: 12500 + k * 100 }], paidAt: k % 4 ? iso(T0 + k * 24 * HOUR + HOUR) : null, createdAt: iso(T0 + k * 24 * HOUR), updatedAt: iso(T0 + k * 24 * HOUR + HOUR) }));
  const tables = { '/v4/locations': locations, '/v4/contacts': contacts, '/v4/conversations': conversations, '/v4/reviews': reviews, '/v4/invoices': invoices };

  const auth = (req) => {
    const b = req.body || {};
    if (req.method !== 'POST' || req.path !== '/oauth/token') return { status: 404, json: { error: 'not_found' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
    if (b.grant_type !== 'refresh_token' || b.refresh_token !== REFRESH) return { status: 400, json: { error: 'invalid_grant', error_description: 'The refresh token is invalid or expired' } };
    issued += 1;
    return { json: { access_token: `podium_access_${issued}`, token_type: 'Bearer', expires_in: 36000, refresh_token: REFRESH } };
  };
  const handler = (req) => {
    if (!/^Bearer podium_access_\d+$/.test(req.headers.authorization || '')) return { status: 401, json: { code: 'unauthorized', message: 'Invalid access token' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 'rate_limited', message: 'Too many requests' } };
    const rows = tables[req.path];
    if (!rows) return { status: 404, json: { code: 'not_found', message: 'Not found' } };
    const from = req.query.get('cursor') ? Number(Buffer.from(req.query.get('cursor'), 'base64').toString()) : 0;
    const limit = Number(req.query.get('limit') || 10);
    const more = from + limit < rows.length;
    return { json: { data: rows.slice(from, from + limit), metadata: { nextCursor: more ? Buffer.from(String(from + limit)).toString('base64') : null } } };
  };

  return { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refresh: REFRESH, handler, auth, advance: () => { contacts.push(contact(160)); } };
};

module.exports = { createPodiumApi, ORIGIN, AUTH_ORIGIN };
