'use strict';
// Recorded Zoho CRM REST API (v8) for the tests, written from Zoho's API
// reference and served the way it documents: a Self Client's refresh token
// exchanged at accounts.zoho.com (a refused client or refresh token is
// answered with HTTP 200 and {"error": ...}), the access token in a
// "Zoho-oauthtoken" header (anything else gets 401 INVALID_TOKEN), records of
// eight modules with the required fields parameter (at most 50 API names,
// only those fields answered), per_page up to 200, sort_by and sort_order,
// converted=false|true|both on Leads, page numbers up to 2,000 records and
// page_token past them (bound to the other parameters), 204 for no records,
// users with type and page, errors as {code, details, message, status}, and
// one 429 TOO_MANY_REQUESTS. Not captured from a real organisation.

const CLIENT_ID = 'recorded-zoho-client-id';
const CLIENT_SECRET = 'recorded-zoho-client-secret';
const REFRESH_TOKEN = 'recorded-zoho-refresh-token';
const HOUR = 3600000;
const MIN = 60000;
const T0 = Date.parse('2025-01-06T09:00:00Z');

// Zoho answers times in the organisation's time zone, with its offset.
const zoned = (ms) => `${new Date(ms - 8 * HOUR).toISOString().slice(0, 19)}-08:00`;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
let seq = 0;
const nextId = () => {
  seq += 1;
  return String(5725767000000000000n + BigInt(seq * 1013));
};

const USERS = Array.from({ length: 12 }, (_, k) => ({
  id: String(5725767000000400000n + BigInt(k)),
  first_name: ['Ana', 'Ben', 'Chen', 'Dara', 'Eli', 'Femi', 'Gita', 'Hugo', 'Ines', 'Jon', 'Kemal', 'Lea'][k],
  last_name: `Seller ${k}`,
  email: `user${k}@example.com`,
  status: k === 11 ? 'deleted' : k === 10 ? 'disabled' : 'active',
  confirm: k !== 9,
  zuid: String(800100200 + k),
  role: { name: k === 0 ? 'CEO' : 'Sales Rep', id: String(5725767000000026005n + BigInt(k === 0 ? 0 : 1)) },
  profile: { name: k === 0 ? 'Administrator' : 'Standard', id: String(5725767000000026011n + BigInt(k === 0 ? 0 : 3)) },
  time_zone: 'America/Los_Angeles',
  locale: 'en_US',
  created_time: zoned(T0 - 200 * 24 * HOUR + k * HOUR),
  Modified_Time: zoned(T0 - 10 * 24 * HOUR + k * HOUR),
})).map((u) => ({ ...u, full_name: `${u.first_name} ${u.last_name}` }));
const ownerOf = (k) => {
  const u = USERS[k % 9];
  return { name: u.full_name, id: u.id, email: u.email };
};

// [module, records, records changed before 2024 (older than the start date)]
const MODULES = [['Leads', 2450, 50], ['Contacts', 640, 0], ['Accounts', 210, 0], ['Deals', 380, 0], ['Tasks', 300, 0], ['Calls', 150, 0], ['Events', 90, 0], ['Products', 40, 0]];

const createZohoApi = () => {
  let data;
  let accounts;
  let contacts;
  let issued = new Set();
  let calls = 0;
  const make = (module, k, at) => {
    const base = { id: nextId(), Owner: ownerOf(k), Created_Time: zoned(at - 3 * 24 * HOUR), Modified_Time: zoned(at), Tag: k % 6 ? [] : [{ name: 'Priority', id: '5725767000000700001' }] };
    const acc = accounts && accounts.length ? accounts[k % accounts.length] : null;
    const con = contacts && contacts.length ? contacts[k % contacts.length] : null;
    switch (module) {
      case 'Leads':
        return { ...base, First_Name: `Lead${k}`, Last_Name: `Person ${k}`, Full_Name: `Lead${k} Person ${k}`, Company: `Company ${k % 300}`, Designation: k % 3 ? 'Manager' : 'Director', Email: `lead${k}@example.org`, Phone: `555-01${String(k % 100).padStart(2, '0')}`, Mobile: null, Website: k % 5 ? null : `https://company${k % 300}.example`, Lead_Source: ['Web Download', 'Cold Call', 'Advertisement', 'Trade Show'][k % 4], Lead_Status: ['Not Contacted', 'Contacted', 'Pre-Qualified', 'Junk Lead'][k % 4], Industry: ['ASP', 'Data/Telecom OEM', 'Large Enterprise'][k % 3], Annual_Revenue: (k % 20) * 50000, No_of_Employees: 10 + (k % 500), Rating: ['Acquired', 'Active', 'Market Failed'][k % 3], City: 'Austin', State: 'TX', Country: 'United States', Converted__s: k % 20 === 0, Converted_Date_Time: k % 20 === 0 ? zoned(at) : null };
      case 'Contacts':
        return { ...base, First_Name: `Contact${k}`, Last_Name: `Person ${k}`, Full_Name: `Contact${k} Person ${k}`, Email: `contact${k}@example.org`, Phone: `555-02${String(k % 100).padStart(2, '0')}`, Mobile: null, Title: 'Buyer', Department: k % 2 ? 'Procurement' : 'IT', Account_Name: acc ? { name: acc.Account_Name, id: acc.id } : null, Lead_Source: 'Web Download', Mailing_City: 'Denver', Mailing_State: 'CO', Mailing_Country: 'United States', Date_of_Birth: k % 7 ? null : '1985-04-12', Email_Opt_Out: k % 9 === 0 };
      case 'Accounts':
        return { ...base, Account_Name: `Company ${k}`, Account_Number: String(10000 + k), Account_Type: ['Customer', 'Prospect', 'Partner'][k % 3], Industry: 'Large Enterprise', Annual_Revenue: 1000000 + k * 1000, Employees: 50 + k, Phone: '555-0300', Website: `https://company${k}.example`, Ownership: 'Private', Parent_Account: k > 5 && k % 10 === 0 ? { name: 'Company 1', id: accounts && accounts[1] ? accounts[1].id : null } : null, Billing_City: 'Seattle', Billing_State: 'WA', Billing_Country: 'United States' };
      case 'Deals':
        return { ...base, Deal_Name: `Deal ${k}`, Amount: 5000 + (k % 40) * 250, Stage: ['Qualification', 'Needs Analysis', 'Proposal/Price Quote', 'Closed Won', 'Closed Lost'][k % 5], Probability: [10, 20, 75, 100, 0][k % 5], Expected_Revenue: (5000 + (k % 40) * 250) * [10, 20, 75, 100, 0][k % 5] / 100, Closing_Date: day(at + 30 * 24 * HOUR), Type: k % 2 ? 'New Business' : 'Existing Business', Lead_Source: 'Partner', Pipeline: 'Standard', Account_Name: acc ? { name: acc.Account_Name, id: acc.id } : null, Contact_Name: con ? { name: con.Full_Name, id: con.id } : null };
      case 'Tasks':
        return { ...base, Subject: `Follow up ${k}`, Status: ['Not Started', 'In Progress', 'Completed'][k % 3], Priority: ['High', 'Normal', 'Low'][k % 3], Due_Date: day(at + 2 * 24 * HOUR), Closed_Time: k % 3 === 2 ? zoned(at) : null, $se_module: 'Accounts', What_Id: acc ? { name: acc.Account_Name, id: acc.id } : null, Who_Id: con ? { name: con.Full_Name, id: con.id } : null };
      case 'Calls':
        return { ...base, Subject: `Call ${k}`, Call_Type: ['Outbound', 'Inbound', 'Missed'][k % 3], Call_Purpose: 'Prospecting', Call_Start_Time: zoned(at - HOUR), Call_Duration: `${String(k % 30).padStart(2, '0')}:15`, Call_Duration_in_seconds: (k % 30) * 60 + 15, Call_Result: k % 3 === 2 ? null : 'Interested', $se_module: 'Deals', What_Id: null, Who_Id: con ? { name: con.Full_Name, id: con.id } : null };
      case 'Events':
        return { ...base, Event_Title: `Meeting ${k}`, Start_DateTime: zoned(at + 24 * HOUR), End_DateTime: zoned(at + 25 * HOUR), All_day: k % 10 === 0, Venue: k % 2 ? 'Online' : 'Office', $se_module: 'Accounts', What_Id: acc ? { name: acc.Account_Name, id: acc.id } : null, Who_Id: null, Participants: [{ type: 'user', participant: USERS[k % 9].id, name: USERS[k % 9].full_name, Email: USERS[k % 9].email, status: 'accepted', invited: true }] };
      case 'Products':
        return { ...base, Product_Name: `Product ${k}`, Product_Code: `P-${100 + k}`, Product_Category: k % 2 ? 'Hardware' : 'Software', Product_Active: k % 8 !== 0, Unit_Price: 99.5 + k, Qty_in_Stock: k % 4 ? 20 + k : 0, Manufacturer: 'AltvetPet Inc.', Vendor_Name: null };
      default:
        return base;
    }
  };

  const build = () => {
    seq = 0;
    issued = new Set();
    calls = 0;
    data = {};
    accounts = null;
    contacts = null;
    // Accounts and contacts first, so the others can point at them.
    for (const [module, total, old] of [MODULES[2], MODULES[1], MODULES[0], ...MODULES.slice(3)]) {
      data[module] = Array.from({ length: total }, (_, k) => {
        const at = k < old ? Date.parse('2023-06-01T00:00:00Z') + k * HOUR : T0 + (k - old) * 7 * MIN + MODULES.findIndex((m) => m[0] === module) * 13 * 1000;
        return make(module, k, at);
      });
      if (module === 'Accounts') accounts = data[module];
      if (module === 'Contacts') contacts = data[module];
    }
  };
  build();

  const error = (status, code, message, details = {}) => ({ status, json: { code, details, message, status: 'error' } });

  const token = (req) => {
    if (req.method !== 'POST' || req.path !== '/oauth/v2/token') return { status: 404, text: 'Not Found' };
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { json: { error: 'unsupported_grant_type' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { json: { error: 'invalid_client' } };
    if (b.refresh_token !== REFRESH_TOKEN) return { json: { error: 'invalid_code' } };
    const access = `recorded-zoho-access-token-${issued.size + 1}`;
    issued.add(access);
    return { json: { access_token: access, scope: 'ZohoCRM.modules.READ ZohoCRM.users.READ', api_domain: 'https://www.zohoapis.com', token_type: 'Bearer', expires_in: 3600 } };
  };

  const sign = (params) => Buffer.from(JSON.stringify(params)).toString('base64url');

  const records = (req, module) => {
    const q = req.query;
    if (!q.get('fields')) return error(400, 'REQUIRED_PARAM_MISSING', 'One of the expected parameter is missing', { param: 'fields' });
    const fields = q.get('fields').split(',');
    if (fields.length > 50) return error(400, 'LIMIT_EXCEEDED', 'Maximum fields limit exceeded', { limit: 50 });
    const perPage = Number(q.get('per_page') || 200);
    if (!(perPage >= 1 && perPage <= 200)) return error(400, 'INVALID_DATA', 'invalid data', { param_name: 'per_page' });
    if (q.get('page') && q.get('page_token')) return error(400, 'AMBIGUITY_DURING_PROCESSING', 'both page and page_token are given');
    const sortBy = q.get('sort_by') || 'id';
    const sortOrder = q.get('sort_order') || 'desc';
    const converted = q.get('converted') || 'false';
    let rows = data[module].slice();
    if (module === 'Leads' && converted !== 'both') rows = rows.filter((r) => r.Converted__s === (converted === 'true'));
    const keyOf = (r) => (sortBy === 'id' ? BigInt(r.id) : BigInt(Date.parse(r[sortBy])) * 10n ** 20n + BigInt(r.id));
    rows.sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
    if (sortOrder === 'desc') rows.reverse();
    const bound = { module, fields: q.get('fields'), perPage, sortBy, sortOrder, converted };
    let offset;
    if (q.get('page_token')) {
      let parsed;
      try {
        parsed = JSON.parse(Buffer.from(q.get('page_token'), 'base64url').toString());
      } catch (e) {
        return error(400, 'INVALID_DATA', 'invalid data', { param_name: 'page_token' });
      }
      if (JSON.stringify(parsed.bound) !== JSON.stringify(bound)) return error(400, 'TOKEN_BOUND_DATA_MISMATCH', 'Token bound data mismatch. Pass the same parameters used to get the page_token');
      offset = parsed.offset;
    } else {
      const page = Number(q.get('page') || 1);
      offset = (page - 1) * perPage;
      if (offset + perPage > 2000) return error(400, 'DISCRETE_PAGINATION_LIMIT_EXCEEDED', 'Cannot fetch more than 2000 records without page_token. Use page_token to fetch beyond 2000 records');
    }
    const slice = rows.slice(offset, offset + perPage);
    if (!slice.length) return { status: 204, text: '' };
    const more = offset + perPage < rows.length;
    const pick = (r) => Object.fromEntries([['id', r.id], ...fields.filter((f) => f in r).map((f) => [f, r[f]])]);
    return {
      json: {
        data: slice.map(pick),
        info: { call: false, per_page: perPage, next_page_token: more ? sign({ bound, offset: offset + perPage }) : null, count: slice.length, sort_by: sortBy, page: Math.floor(offset / perPage) + 1, previous_page_token: offset ? sign({ bound, offset: Math.max(0, offset - perPage) }) : null, page_token_expiry: more ? zoned(Date.now() + 24 * HOUR) : null, sort_order: sortOrder, email: false, more_records: more },
      },
    };
  };

  const users = (req) => {
    const type = req.query.get('type') || 'AllUsers';
    const perPage = Number(req.query.get('per_page') || 200);
    const page = Number(req.query.get('page') || 1);
    const pick = {
      AllUsers: () => true,
      ActiveUsers: (u) => u.status === 'active',
      DeletedUsers: (u) => u.status === 'deleted',
      CurrentUser: (u) => u.id === USERS[0].id,
    }[type];
    if (!pick) return error(400, 'INVALID_DATA', 'invalid data', { param_name: 'type' });
    const list = USERS.filter(pick);
    const slice = list.slice((page - 1) * perPage, page * perPage);
    if (!slice.length) return { status: 204, text: '' };
    return { json: { users: slice, info: { per_page: perPage, count: slice.length, page, more_records: page * perPage < list.length } } };
  };

  const api = (req) => {
    const m = /^Zoho-oauthtoken (.+)$/.exec(req.headers.authorization || '');
    if (!m || !issued.has(m[1])) return error(401, 'INVALID_TOKEN', 'invalid oauth token');
    calls += 1;
    if (calls === 7) return error(429, 'TOO_MANY_REQUESTS', 'The number of requests exceeds the allowed limit. Try again later.');
    if (req.path === '/crm/v8/users') return users(req);
    const mod = /^\/crm\/v8\/([A-Za-z_]+)$/.exec(req.path);
    if (mod && data[mod[1]]) return records(req, mod[1]);
    return error(400, 'INVALID_MODULE', 'the module name given seems to be invalid');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH_TOKEN,
    token,
    api,
    reset: build,
    // 5 new leads and 3 changed; 2 new contacts; 4 changed deals; 1 new task.
    advance: () => {
      const now = Date.now() - 10 * MIN;
      const touch = (r, k) => {
        r.Modified_Time = zoned(now + k * 1000);
      };
      for (let k = 0; k < 5; k += 1) data.Leads.push(make('Leads', 3000 + k, now + k * 1000));
      [100, 200, 300].forEach((i, k) => {
        data.Leads[i].Lead_Status = 'Contacted';
        touch(data.Leads[i], 10 + k);
      });
      for (let k = 0; k < 2; k += 1) data.Contacts.push(make('Contacts', 3000 + k, now + 20000 + k * 1000));
      [5, 15, 25, 35].forEach((i, k) => {
        data.Deals[i].Stage = 'Closed Won';
        touch(data.Deals[i], 30 + k);
      });
      data.Tasks.push(make('Tasks', 3000, now + 40000));
    },
  };
};

module.exports = { createZohoApi };
