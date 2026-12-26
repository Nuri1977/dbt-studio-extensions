'use strict';
// Recorded CloudTalk REST API for the tests, written by hand in the shape of
// CloudTalk's API reference (developers.cloudtalk.io); NOT captured from a
// real account. Every name in it is made up.
//
// Basic auth with the API key ID and secret. Lists answer { responseData: {
// itemsCount, pageCount, pageNumber, limit, data } }, each item an object of
// models ({ Cdr, Contact, Agent }), and take page and limit; calls also take
// date_from ("YYYY-MM-DD HH:MM:SS"). Errors are { responseData: { status,
// message } }; one 429.

const ORIGIN = 'https://my.cloudtalk.io';
const AUTH = `Basic ${Buffer.from('ct_id_recorded:ct_secret_recorded').toString('base64')}`;
const DAY = 24 * 3600000;
const stamp = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 19);

const createCloudtalkApi = () => {
  let calls = 0;
  const T0 = Date.now() - 300 * DAY;
  const agents = [1, 2].map((k) => ({ Agent: { id: k, firstname: `Agent`, lastname: String(k), email: `agent${k}@acme.example`, extension: `10${k}`, availability_status: k === 1 ? 'online' : 'offline', default_country_code: 'US', default_number: '+15550100', associated_numbers: ['+15550100'] } }));
  const contacts = [0, 1, 2, 3, 4].map((k) => ({ Contact: { id: 400 + k, name: `Client ${k}`, title: 'CTO', company: 'Client Co', industry: 'software', website: '', city: 'Austin', country_id: 840, favorite_agent: 1, created: stamp(T0), modified: stamp(T0) }, ContactNumber: [{ public_number: `+1555020${k}` }], ContactEmail: [{ email: `client${k}@mail.example` }], Tag: k % 2 ? [] : [{ name: 'lead' }] }));
  const cdrs = [];
  const add = (k) => cdrs.push({ Cdr: { id: 6000 + k, type: k % 3 ? 'incoming' : 'outgoing', billsec: 60 + k, talking_time: 55 + k, waiting_time: 5, wrapup_time: 10, public_internal: '+15550100', public_external: '+15550200', recorded: k % 2 === 0, is_voicemail: false, is_redirected: false, user_id: 1 + (k % 2), recording_link: null, started_at: stamp(T0 + k * 2 * DAY), answered_at: stamp(T0 + k * 2 * DAY + 5000), ended_at: stamp(T0 + k * 2 * DAY + 65000) }, Contact: { id: 400 + (k % 5), name: `Client ${k % 5}` }, Agent: { id: 1 + (k % 2) } });
  for (let k = 0; k < 140; k += 1) add(k);
  const page = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 1000), 1000);
    const p = Number(q.get('page') || 1);
    return { json: { responseData: { itemsCount: rows.length, pageCount: Math.max(1, Math.ceil(rows.length / limit)), pageNumber: p, limit, data: rows.slice((p - 1) * limit, p * limit) } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { responseData: { status: 401, message: 'Unauthorized' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { responseData: { status: 429, message: 'Too many requests' } } };
    if (req.path === '/api/agents/index.json') return page(agents, req.query);
    if (req.path === '/api/contacts/index.json') return page(contacts, req.query);
    if (req.path === '/api/calls/index.json') {
      const from = req.query.get('date_from') || '';
      return page(cdrs.filter((c) => c.Cdr.started_at >= from), req.query);
    }
    return { status: 404, json: { responseData: { status: 404, message: 'Not found' } } };
  };
  return { handler, advance: () => add(141) };
};

module.exports = { createCloudtalkApi, ORIGIN };
