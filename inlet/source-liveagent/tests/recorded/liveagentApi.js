'use strict';
// Recorded LiveAgent API v3 for the tests, written by hand in the shape of
// LiveAgent's API v3 reference (<account>.ladesk.com/docs/api/v3); NOT
// captured from a real account. Every name in it is made up.
//
// API key in the apikey header. Lists are plain arrays, paged with _page and
// _perPage; tickets take _filters (a JSON list of [field, op, value]) and
// _sortField. Times are text without a zone. One 429 on the way.

const ORIGIN = 'https://acme.ladesk.com';
const KEY = 'liveagent_recorded_key';

const createLiveagentApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * 3600000;
  const at = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
  const agents = [1, 2].map((k) => ({ id: `ag${k}`, name: `Agent ${k}`, email: `agent${k}@help.example`, role: k === 1 ? 'owner' : 'agent', status: 'A', online_status: 'T', avatar_url: null, last_pswd_change: at(T0) }));
  const departments = [{ department_id: 'dep1', name: 'Support', online_status: 'T', agents: [{ agent_id: 'ag1' }] }, { department_id: 'dep2', name: 'Billing', online_status: 'N', agents: [] }];
  const tickets = [];
  const addTicket = (k, t = T0 + k * 600000) => tickets.push({ id: `t${k}`, code: `ABC-${1000 + k}`, subject: `Question ${k}`, status: k % 3 ? 'R' : 'N', channel_type: k % 2 ? 'E' : 'C', departmentid: 'dep1', agentid: k % 3 ? 'ag1' : null, owner_contactid: `c${k % 30}`, owner_email: `c${k % 30}@mail.example`, owner_name: `Customer ${k % 30}`, tags: k % 5 ? [] : ['vip'], custom_fields: [], date_created: at(t), date_changed: at(t + 60000), date_resolved: k % 3 ? at(t + 120000) : null, date_due: null });
  for (let k = 0; k < 120; k += 1) addTicket(k);
  const contacts = Array.from({ length: 30 }, (_, k) => ({ id: `c${k}`, firstname: 'Customer', lastname: String(k), type: 'V', emails: [`c${k}@mail.example`], phones: [], company_id: null, language: 'en', date_created: at(T0 + k * 1000) }));
  const tags = [{ id: 'tg1', name: 'vip', color: 'FFFFFF', background_color: 'FF0000', is_public: 'Y' }, { id: 'tg2', name: 'bug', color: '000000', background_color: 'FFFF00', is_public: 'Y' }];

  const page = (rows, req) => {
    const n = Number(req.query.get('_page') || 1);
    const size = Number(req.query.get('_perPage') || 10);
    return { json: rows.slice((n - 1) * size, n * size) };
  };
  const handler = (req) => {
    if (req.headers.apikey !== KEY) return { status: 401, json: { message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const p = req.path.replace('/api/v3', '');
    if (p === '/agents') return page(agents, req);
    if (p === '/departments') return { json: departments };
    if (p === '/tags') return { json: tags };
    if (p === '/contacts') return page(contacts, req);
    if (p === '/tickets') {
      const filters = JSON.parse(req.query.get('_filters') || '[]');
      const f = filters.find((x) => x[0] === 'date_changed' && x[1] === 'D>=');
      if (!f || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(f[2])) return { status: 400, json: { message: 'bad _filters' } };
      const rows = tickets.filter((x) => x.date_changed >= f[2]).sort((a, b) => a.date_changed.localeCompare(b.date_changed));
      return page(rows, req);
    }
    return { status: 404, json: { message: 'Not found' } };
  };
  return { key: KEY, handler, advance: () => {
    tickets[5].date_changed = at(Date.now() - 60000);
    tickets[5].status = 'R';
    addTicket(120, Date.now() - 120000);
  } };
};

module.exports = { createLiveagentApi, ORIGIN };
