'use strict';
// Recorded GetResponse API v3 for the tests, written by hand in the shape of
// GetResponse's API reference (apireference.getresponse.com); NOT captured
// from a real account. Every name in it is made up.
//
// X-Auth-Token: api-key <key>. Lists are bare JSON arrays, paged with page and
// perPage (TotalPages in the headers). Contacts take query[createdOn][from]
// (a day) and sort[createdOn]. Errors are { httpStatus, code, message }; one
// 429 on the way.

const ORIGIN = 'https://api.getresponse.com';
const KEY = 'getresponse_recorded_key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+0000');

const createGetResponseApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const campaigns = ['Customers', 'Leads'].map((n, k) => ({ campaignId: `C${k}`, href: `https://api.getresponse.com/v3/campaigns/C${k}`, name: n.toLowerCase(), techName: `tn${k}`, description: n, languageCode: 'EN', isDefault: k === 0, createdOn: iso(MIDNIGHT - 400 * DAY) }));
  const contact = (k, t) => ({ contactId: `c${k}`, href: `https://api.getresponse.com/v3/contacts/c${k}`, name: `Reader ${k}`, email: `r${k}@mail.example`, note: null, origin: k % 2 ? 'api' : 'import', dayOfCycle: k % 4 ? String(k % 10) : null, changedOn: iso(t + HOUR), timeZone: 'Europe/Berlin', ipAddress: '192.0.2.1', activities: `https://api.getresponse.com/v3/contacts/c${k}/activities`, campaign: { campaignId: campaigns[k % 2].campaignId, href: campaigns[k % 2].href, name: campaigns[k % 2].name }, createdOn: iso(t), scoring: k % 5, engagementScore: (k % 5) + 1 });
  // 150 contacts, one every 12 hours over the last 75 days.
  const contacts = Array.from({ length: 150 }, (_, k) => contact(k, MIDNIGHT - (149 - k) * 12 * HOUR + HOUR));
  const newsletters = Array.from({ length: 3 }, (_, k) => ({ newsletterId: `N${k}`, href: `https://api.getresponse.com/v3/newsletters/N${k}`, name: `Issue ${k}`, type: 'broadcast', status: 'sent', editor: 'custom', subject: `News ${k}`, campaign: { campaignId: 'C0' }, fromField: { fromFieldId: 'F', email: 'news@shop.example' }, sendOn: iso(MIDNIGHT - k * 7 * DAY), createdOn: iso(MIDNIGHT - k * 7 * DAY - DAY), sendMetrics: { status: 'finished', sentMessages: 120 } }));
  const autoresponders = [0, 1].map((k) => ({ autoresponderId: `A${k}`, href: `https://api.getresponse.com/v3/autoresponders/A${k}`, name: `Welcome ${k}`, subject: `Hello ${k}`, status: 'enabled', editor: 'custom', campaignId: 'C0', triggerSettings: { type: 'onday', dayOfCycle: k }, statistics: { delivered: 50 }, createdOn: iso(MIDNIGHT - 300 * DAY) }));
  const fields = ['company', 'city'].map((n, k) => ({ customFieldId: `F${k}`, href: `https://api.getresponse.com/v3/custom-fields/F${k}`, name: n, fieldType: 'text', valueType: 'string', format: 'text', type: 'text', hidden: false, values: [] }));

  const page = (rows, q) => {
    const p = Number(q.get('page') || 1);
    const per = Number(q.get('perPage') || 100);
    return { headers: { totalcount: String(rows.length), totalpages: String(Math.ceil(rows.length / per)), currentpage: String(p) }, json: rows.slice((p - 1) * per, p * per) };
  };
  const handler = (req) => {
    if (req.headers['x-auth-token'] !== `api-key ${KEY}`) return { status: 401, json: { httpStatus: 401, code: 1014, message: 'Unable to authenticate request. Check credentials or authentication method details' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { httpStatus: 429, code: 1017, message: 'Throttling limit reached' } };
    const p = req.path.replace('/v3', '');
    if (p === '/accounts') return { json: { accountId: 'acc', email: 'owner@shop.example' } };
    if (p === '/contacts') {
      const from = req.query.get('query[createdOn][from]');
      if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) return { status: 400, json: { httpStatus: 400, code: 1000, message: 'Invalid date' } };
      if (req.query.get('sort[createdOn]') !== 'ASC') return { status: 400, json: { httpStatus: 400, code: 1000, message: 'expected sort' } };
      return page(contacts.filter((c) => !from || c.createdOn >= `${from}T00:00:00+0000`), req.query);
    }
    const rows = { '/campaigns': campaigns, '/newsletters': newsletters, '/autoresponders': autoresponders, '/custom-fields': fields }[p];
    if (rows) return page(rows, req.query);
    return { status: 404, json: { httpStatus: 404, code: 1013, message: 'Resource not found' } };
  };

  return { key: KEY, handler, advance: () => { contacts.push(contact(150, MIDNIGHT + 2 * HOUR)); } };
};

module.exports = { createGetResponseApi, ORIGIN };
