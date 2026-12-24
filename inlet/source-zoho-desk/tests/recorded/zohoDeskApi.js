'use strict';
// Recorded Zoho Desk API (v1) for the tests, written by hand in the shape of
// Zoho Desk's own API reference (desk.zoho.com/DeskAPIDocument); NOT
// captured from a real organization.
//
// - Token: POST https://accounts.zoho.com/oauth/v2/token with
//   grant_type=refresh_token, client_id, client_secret and refresh_token in
//   the form; a refused client or refresh token is answered with HTTP 200 and
//   {"error": "invalid_code"} (or "invalid_client").
// - https://desk.zoho.com/api/v1 with "Authorization: Zoho-oauthtoken <token>"
//   (anything else: 401 INVALID_OAUTH) and the orgId header (missing or
//   wrong: 422). Errors as { errorCode, message }; one 429 on the way.
// - Lists (/contacts, /accounts, /agents, /departments, /products, /tasks)
//   take from (an index from 0) and limit (at most 100 here) and answer
//   { data: [...] }, or HTTP 204 with no body past the end.
// - GET /tickets/search takes modifiedTimeRange=<from>,<to> (ISO times,
//   both ends included), sortBy (modifiedTime ascending, -modifiedTime
//   descending), from and limit; { data, count }, or 204 when nothing matches.
// - GET /myinfo: the agent the token belongs to.
// Times are ISO 8601 with milliseconds and Z. Custom fields come in cf.

const ORIGIN = 'https://desk.zoho.com';
const AUTH_ORIGIN = 'https://accounts.zoho.com';
const CLIENT_ID = '1000.SAMPLECLIENTFORTESTS';
const CLIENT_SECRET = 'sample-client-secret-for-tests';
const REFRESH_TOKEN = 'sample-refresh-token-for-tests';
const ORG_ID = '60001234567';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const ts = (t) => new Date(t).toISOString();
const id = (base, k) => String(base + k);
const STATUSES = [['Open', 'Open'], ['On Hold', 'On Hold'], ['Escalated', 'Open'], ['Closed', 'Closed']];

const createZohoDeskApi = () => {
  const issued = new Set();
  let calls = 0;
  let data;

  const ticket = (k, created, modified) => {
    const [status, statusType] = STATUSES[k % 4];
    return {
      id: id(400000000, k),
      ticketNumber: String(1000 + k),
      subject: `Question ${k}`,
      status,
      statusType,
      priority: ['High', 'Medium', 'Low'][k % 3],
      channel: ['Email', 'Phone', 'Web', 'Chat'][k % 4],
      classification: k % 5 ? 'Question' : 'Problem',
      category: k % 2 ? 'Billing' : null,
      subCategory: null,
      language: 'English',
      email: `customer${k % 250}@example.com`,
      phone: null,
      contactId: id(500000000, k % 250),
      accountId: k % 3 ? id(600000000, k % 120) : null,
      departmentId: id(700000000, k % 3),
      assigneeId: k % 7 ? id(800000000, k % 14) : null,
      teamId: null,
      productId: k % 4 === 1 ? id(900000000, k % 25) : null,
      threadCount: String(1 + (k % 5)),
      commentCount: String(k % 3),
      isSpam: false,
      isOverDue: k % 11 === 0,
      isEscalated: status === 'Escalated',
      dueDate: ts(created + 3 * DAY),
      responseDueDate: null,
      customerResponseTime: ts(created + HOUR),
      closedTime: statusType === 'Closed' ? ts(modified) : null,
      webUrl: `https://desk.zoho.com/support/sample/ShowHomePage.do#Cases/dv/${id(400000000, k)}`,
      cf: { cf_plan: ['Free', 'Pro', 'Enterprise'][k % 3], cf_seats: String(k % 50) },
      createdTime: ts(created),
      modifiedTime: ts(modified),
    };
  };

  const build = () => {
    // 330 tickets, one changed every six hours from mid-December 2024; the
    // 40 oldest last changed before 2025.
    const tickets = Array.from({ length: 330 }, (_, k) => {
      const modified = T0 + (k - 40) * 6 * HOUR + 17 * 60 * 1000;
      return ticket(k, modified - 2 * DAY, modified);
    });
    const contacts = Array.from({ length: 250 }, (_, k) => ({
      id: id(500000000, k), firstName: `First${k}`, lastName: `Last${k}`, email: `customer${k}@example.com`, secondaryEmail: null, phone: k % 2 ? `+38970${String(k).padStart(6, '0')}` : null, mobile: null,
      title: k % 3 ? 'Buyer' : null, type: k % 10 ? 'Customer' : 'Prospect', accountId: k % 2 ? id(600000000, k % 120) : null, ownerId: id(800000000, k % 14), isAnonymous: false, isSpam: false,
      webUrl: `https://desk.zoho.com/support/sample/ShowHomePage.do#Contacts/dv/${id(500000000, k)}`, cf: { cf_tier: k % 2 ? 'Gold' : 'Silver' }, createdTime: ts(T0 - (300 - k) * DAY), modifiedTime: ts(T0 + k * HOUR),
    }));
    const accounts = Array.from({ length: 120 }, (_, k) => ({
      id: id(600000000, k), accountName: `Company ${k}`, email: `info@company${k}.example.com`, website: `https://company${k}.example.com`, phone: null, industry: ['Software', 'Retail', 'Health'][k % 3],
      ownerId: id(800000000, k % 14), webUrl: `https://desk.zoho.com/support/sample/ShowHomePage.do#Accounts/dv/${id(600000000, k)}`, cf: {}, createdTime: ts(T0 - (200 - k) * DAY), modifiedTime: ts(T0 + k * DAY),
    }));
    const agents = Array.from({ length: 14 }, (_, k) => ({
      id: id(800000000, k), firstName: `Agent${k}`, lastName: `Support${k}`, name: `Agent${k} Support${k}`, emailId: `agent${k}@example.com`, status: k === 13 ? 'DISABLED' : 'ACTIVE',
      roleId: id(110000000, k % 3), profileId: id(120000000, k % 2), isConfirmed: true, zuid: String(70000000 + k), associatedDepartmentIds: [id(700000000, k % 3)], photoURL: null,
    }));
    const departments = ['Support', 'Billing', 'Sales'].map((name, k) => ({ id: id(700000000, k), name, description: `${name} desk`, nameInCustomerPortal: name, isEnabled: true, isDefault: k === 0, creatorId: id(800000000, 0), createdTime: ts(T0 - 400 * DAY + k * DAY), chatStatus: 'AVAILABLE' }));
    const products = Array.from({ length: 25 }, (_, k) => ({ id: id(900000000, k), productName: `Product ${k}`, productCode: `P-${k}`, unitPrice: 10 + k * 2.5, ownerId: id(800000000, k % 14), departmentIds: [id(700000000, k % 3)], createdTime: ts(T0 - 100 * DAY), modifiedTime: ts(T0 + k * DAY) }));
    const tasks = Array.from({ length: 140 }, (_, k) => ({
      id: id(130000000, k), subject: `Follow up ${k}`, status: k % 3 ? 'Completed' : 'Not Started', priority: 'Normal', category: 'Call', ticketId: id(400000000, k * 2), ownerId: id(800000000, k % 14), departmentId: id(700000000, k % 3),
      dueDate: ts(T0 + k * DAY), completedTime: k % 3 ? ts(T0 + k * DAY - HOUR) : null, createdTime: ts(T0 + (k - 2) * DAY), modifiedTime: ts(T0 + k * DAY),
    }));
    data = { tickets, contacts, accounts, agents, departments, products, tasks };
  };
  build();

  const fail = (status, errorCode, message) => ({ status, json: { errorCode, message } });

  const token = (req) => {
    if (req.method !== 'POST' || req.path !== '/oauth/v2/token') return { status: 404, text: 'Not Found' };
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { json: { error: 'unsupported_grant_type' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { json: { error: 'invalid_client' } };
    if (b.refresh_token !== REFRESH_TOKEN) return { json: { error: 'invalid_code' } };
    const access = `sample-access-token-for-tests-${issued.size + 1}`;
    issued.add(access);
    return { json: { access_token: access, scope: 'Desk.tickets.READ Desk.contacts.READ', api_domain: 'https://www.zohoapis.com', token_type: 'Bearer', expires_in: 3600 } };
  };

  const page = (req, rows) => {
    const from = Number(req.query.get('from') ?? 0);
    const limit = Number(req.query.get('limit') ?? 10);
    if (!Number.isInteger(from) || from < 0) return fail(422, 'INVALID_DATA', "The value passed for 'from' is invalid.");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fail(422, 'INVALID_DATA', "The value passed for 'limit' is invalid.");
    const out = rows.slice(from, from + limit);
    return out.length ? { json: { data: out } } : { status: 204, text: '' };
  };

  const search = (req) => {
    const range = req.query.get('modifiedTimeRange');
    const parts = range ? range.split(',') : [];
    if (parts.length !== 2 || parts.some((p) => Number.isNaN(Date.parse(p)))) return fail(422, 'INVALID_DATA', "The value passed for 'modifiedTimeRange' is invalid.");
    const [a, b] = parts.map(Date.parse);
    const sortBy = req.query.get('sortBy') || 'relevance';
    if (!['relevance', 'modifiedTime', '-modifiedTime', 'createdTime', '-createdTime'].includes(sortBy)) return fail(422, 'INVALID_DATA', "The value passed for 'sortBy' is invalid.");
    let rows = data.tickets.filter((t) => Date.parse(t.modifiedTime) >= a && Date.parse(t.modifiedTime) <= b);
    if (sortBy.endsWith('modifiedTime')) rows = [...rows].sort((x, y) => Date.parse(x.modifiedTime) - Date.parse(y.modifiedTime));
    if (sortBy === '-modifiedTime') rows.reverse();
    const res = page(req, rows);
    if (res.json) res.json.count = rows.length;
    return res;
  };

  const api = (req) => {
    if (!/^Zoho-oauthtoken /.test(req.headers.authorization || '') || !issued.has(req.headers.authorization.slice(16))) return fail(401, 'INVALID_OAUTH', 'The OAuth Token you provided is invalid.');
    if (req.headers.orgid !== ORG_ID) return fail(422, 'UNPROCESSABLE_ENTITY', "The value passed for the 'orgId' header is invalid.");
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { errorCode: 'THROTTLES_EXCEEDED', message: 'You have exceeded the number of API calls allowed.' } };
    if (req.method !== 'GET') return fail(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
    const p = req.path.replace(/^\/api\/v1/, '');
    if (p === '/myinfo') return { json: { id: id(800000000, 0), firstName: 'Agent0', lastName: 'Support0', emailId: 'agent0@example.com', status: 'ACTIVE', roleId: id(110000000, 0) } };
    if (p === '/tickets/search') return search(req);
    const lists = { '/contacts': 'contacts', '/accounts': 'accounts', '/agents': 'agents', '/departments': 'departments', '/products': 'products', '/tasks': 'tasks' };
    if (lists[p]) return page(req, data[lists[p]]);
    return fail(404, 'URL_NOT_FOUND', 'The URL you requested could not be found.');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH_TOKEN,
    orgId: ORG_ID,
    token,
    api,
    // Three new tickets and two changed (one closed); a new contact and agent.
    advance: () => {
      const now = Date.now();
      data.tickets.push(ticket(330, now - 5 * HOUR, now - 5 * HOUR), ticket(331, now - 4 * HOUR, now - 4 * HOUR), ticket(332, now - 3 * HOUR, now - 3 * HOUR));
      Object.assign(data.tickets[200], { status: 'Closed', statusType: 'Closed', closedTime: ts(now - 2 * HOUR), modifiedTime: ts(now - 2 * HOUR) });
      Object.assign(data.tickets[100], { priority: 'High', modifiedTime: ts(now - HOUR) });
      data.contacts.push({ ...data.contacts[0], id: id(500000000, 250), email: 'customer250@example.com', firstName: 'First250', createdTime: ts(now - HOUR), modifiedTime: ts(now - HOUR) });
      data.agents.push({ ...data.agents[0], id: id(800000000, 14), emailId: 'agent14@example.com', firstName: 'Agent14' });
    },
  };
};

module.exports = { createZohoDeskApi, ORIGIN, AUTH_ORIGIN };
