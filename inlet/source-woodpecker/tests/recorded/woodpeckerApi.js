'use strict';
// Recorded Woodpecker v1 REST API for the tests, written by hand in the shape
// of Woodpecker's API docs; NOT captured from a real account. Every name in it
// is made up.
//
// x-api-key header. /campaign_list answers a plain list; /prospects takes
// page, per_page and campaigns_id and answers a plain list (empty past the
// end). Errors are { status: { status, code, msg } }; one 429 on the way.

const ORIGIN = 'https://api.woodpecker.co';
const KEY = 'woodpecker_recorded_key';
const HOUR = 3600000;
// Woodpecker writes times like 2026-03-01T16:02:51+0100.
const wp = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, '+0000');

const createWoodpeckerApi = () => {
  let calls = 0;
  const T0 = Date.now() - 60 * 24 * HOUR;
  const at = (k) => wp(T0 + k * HOUR);
  const campaigns = [1, 2, 3].map((k) => ({ id: 40 + k, name: `Outreach ${k}`, status: k === 3 ? 'PAUSED' : 'RUNNING', created: at(k), from_name: 'Sam Seller', from_email: 'sam@sales.example', folder_id: 1, folder_name: 'Default', gdpr_unsubscribe: true }));
  const prospect = (k) => ({ id: 7000 + k, email: `p${k}@buyer.example`, first_name: 'Pat', last_name: String(k), company: `Buyer ${k % 30}`, industry: 'Retail', website: null, linkedin_url: null, title: 'Owner', phone: '', address: '', city: 'Austin', state: 'TX', country: 'US', tags: k % 4 ? '' : '#vip, #q3', status: k % 11 ? 'ACTIVE' : 'REPLIED', last_contacted: at(100 + k), last_replied: k % 11 ? null : at(120 + k), updated: at(100 + k), campaigns_details: [{ campaign_id: campaigns[k % 3].id, campaign_name: campaigns[k % 3].name, campaign_prospect_status: 'ACTIVE' }] });
  const prospects = Array.from({ length: 1100 }, (_, k) => prospect(k));

  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { status: { status: 'ERROR', code: 'E_AUTH', msg: 'Invalid API key' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status: { status: 'ERROR', code: 'E_LIMIT', msg: 'Too many requests' } } };
    const p = req.path.replace('/rest/v1', '');
    if (p === '/campaign_list') return { json: campaigns };
    if (p === '/prospects') {
      const page = Number(req.query.get('page') || 1);
      const per = Number(req.query.get('per_page') || 100);
      const cid = Number(req.query.get('campaigns_id') || 0);
      const rows = cid ? prospects.filter((x) => x.campaigns_details[0].campaign_id === cid) : prospects;
      return { json: rows.slice((page - 1) * per, page * per) };
    }
    return { status: 404, json: { status: { status: 'ERROR', code: 'E_NOT_FOUND', msg: 'Not found' } } };
  };

  return {
    key: KEY,
    handler,
    // A new prospect, in campaign 42.
    advance: () => { prospects.push(prospect(1101)); },
  };
};

module.exports = { createWoodpeckerApi, ORIGIN };
