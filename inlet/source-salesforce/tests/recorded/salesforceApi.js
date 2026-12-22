'use strict';
// Recorded Salesforce REST API for the tests: the OAuth token endpoint, the
// versions list, the global describe, object describes in the documented
// shape (a few dozen fields of six standard objects and one custom object),
// and /query and /queryAll answering the SOQL this connector sends
// (SELECT ... FROM ... [WHERE <time> >= <literal>] ORDER BY <time> ASC, Id ASC),
// in batches of 2,000 with nextRecordsUrl. Not captured from a real org.

const INSTANCE = 'https://rosetta-test.my.salesforce.com';
const CLIENT = { id: '3MVG9recorded', secret: 'recorded-secret', refresh: '5Aep861recorded' };
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;

const f = (name, type, extra = {}) => ({ name, type, label: name.replace(/__c$/, '').replace(/([a-z])([A-Z])/g, '$1 $2'), nillable: type !== 'boolean', ...extra });
const SYSTEM = [f('Id', 'id'), f('IsDeleted', 'boolean'), f('CreatedDate', 'datetime'), f('CreatedById', 'reference'), f('LastModifiedDate', 'datetime'), f('LastModifiedById', 'reference'), f('SystemModstamp', 'datetime')];
const OBJECTS = {
  Account: { prefix: '001', count: 300, fields: [...SYSTEM, f('Name', 'string'), f('Type', 'picklist'), f('Industry', 'picklist'), f('AnnualRevenue', 'currency', { precision: 18, scale: 2 }), f('NumberOfEmployees', 'int'), f('BillingStreet', 'textarea'), f('BillingCity', 'string'), f('BillingCountry', 'string'), f('BillingAddress', 'address'), f('Phone', 'phone'), f('Website', 'url'), f('OwnerId', 'reference'), f('Rating__c', 'double', { precision: 3, scale: 1 }), f('Logo__c', 'base64')] },
  Contact: { prefix: '003', count: 2600, fields: [...SYSTEM, f('AccountId', 'reference'), f('FirstName', 'string'), f('LastName', 'string'), f('Email', 'email'), f('Title', 'string'), f('Birthdate', 'date'), f('HasOptedOutOfEmail', 'boolean'), f('MailingAddress', 'address'), f('MailingCity', 'string'), f('LeadSource', 'picklist')] },
  Lead: { prefix: '00Q', count: 180, fields: [...SYSTEM, f('FirstName', 'string'), f('LastName', 'string'), f('Company', 'string'), f('Status', 'picklist'), f('IsConverted', 'boolean'), f('ConvertedDate', 'date'), f('Email', 'email')] },
  Opportunity: { prefix: '006', count: 420, fields: [...SYSTEM, f('AccountId', 'reference'), f('Name', 'string'), f('StageName', 'picklist'), f('Amount', 'currency', { precision: 18, scale: 2 }), f('Probability', 'percent', { precision: 3, scale: 0 }), f('CloseDate', 'date'), f('IsClosed', 'boolean'), f('IsWon', 'boolean'), f('ForecastCategory', 'picklist')] },
  Case: { prefix: '500', count: 90, fields: [...SYSTEM, f('CaseNumber', 'string'), f('AccountId', 'reference'), f('ContactId', 'reference'), f('Status', 'picklist'), f('Priority', 'picklist'), f('Subject', 'string'), f('ClosedDate', 'datetime')] },
  User: { prefix: '005', count: 12, fields: [f('Id', 'id'), f('CreatedDate', 'datetime'), f('LastModifiedDate', 'datetime'), f('SystemModstamp', 'datetime'), f('Username', 'string'), f('Name', 'string'), f('Email', 'email'), f('IsActive', 'boolean'), f('TimeZoneSidKey', 'picklist')] },
  Invoice__c: { prefix: 'a01', count: 75, custom: true, fields: [...SYSTEM, f('Name', 'string'), f('Account__c', 'reference'), f('Total__c', 'currency', { precision: 16, scale: 2 }), f('Paid__c', 'boolean'), f('Due__c', 'date')] },
  // In the org but not queryable, as some setup objects are.
  AccountHistoryShadow: { prefix: '0X1', count: 0, queryable: false, fields: [f('Id', 'id')] },
};

const idOf = (prefix, i) => `${prefix}${'Rec'}${String(i).padStart(12, '0')}`.slice(0, 18);
const sfTime = (ms) => new Date(ms).toISOString().replace('Z', '+0000');
const STAGES = ['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'];

const valueFor = (obj, field, i, modified) => {
  switch (field.name) {
    case 'Id': return idOf(OBJECTS[obj].prefix, i);
    case 'IsDeleted': return false;
    case 'CreatedDate': return sfTime(modified - 24 * HOUR);
    case 'LastModifiedDate':
    case 'SystemModstamp': return sfTime(modified);
    case 'Name': return obj === 'User' ? `User ${i}` : `${obj.replace(/__c$/, '')} ${i}`;
    case 'StageName': return STAGES[i % STAGES.length];
    case 'Email': return `person${i}@example.com`;
    case 'AccountId':
    case 'Account__c': return idOf('001', (i % 300) + 1);
    default: break;
  }
  switch (field.type) {
    case 'boolean': return i % 3 === 0;
    case 'int': return (i * 7) % 5000;
    case 'currency': return Math.round(((i * 1234.5) % 900000) * 100) / 100;
    case 'percent': return (i * 10) % 100;
    case 'double': return Math.round(((i % 50) / 10) * 10) / 10;
    case 'date': return new Date(T0 + i * 24 * HOUR).toISOString().slice(0, 10);
    case 'datetime': return i % 4 ? null : sfTime(modified);
    case 'reference': return idOf('005', (i % 12) + 1);
    case 'address': return { city: 'Skopje', country: 'MK', street: 'Ulica 1' };
    case 'base64': return '/services/data/v62.0/sobjects/Account/x/Logo__c';
    default: return `${field.name} ${i}`;
  }
};

const makeRecord = (obj, i, modified) => {
  const r = { attributes: { type: obj, url: `/services/data/v62.0/sobjects/${obj}/${idOf(OBJECTS[obj].prefix, i)}` } };
  for (const field of OBJECTS[obj].fields) r[field.name] = valueFor(obj, field, i, modified);
  return r;
};

const build = () => {
  const data = {};
  for (const [obj, def] of Object.entries(OBJECTS)) {
    data[obj] = Array.from({ length: def.count }, (_, k) => makeRecord(obj, k + 1, T0 + Math.floor((k * 700 * 24 * HOUR) / Math.max(def.count, 1))));
  }
  return data;
};

const parseSoql = (q) => {
  const m = /^SELECT (.+?) FROM (\w+)(?: WHERE (\w+) >= (\S+))?(?: ORDER BY (\w+) ASC(?:, Id ASC)?)?$/.exec(q.trim());
  if (!m) return null;
  return { fields: m[1].split(',').map((s) => s.trim()), object: m[2], whereField: m[3], since: m[4], orderBy: m[5] };
};

const createSalesforceApi = () => {
  let data = build();
  const cursors = new Map();
  let tokens = 0;
  const valid = new Set();
  const sfError = (status, errorCode, message) => ({ status, json: [{ message, errorCode }] });

  const handler = (req) => {
    if (req.path === '/services/oauth2/token' && req.method === 'POST') {
      const b = req.body || {};
      const ok = b.client_id === CLIENT.id && b.client_secret === CLIENT.secret && (b.grant_type === 'client_credentials' || (b.grant_type === 'refresh_token' && b.refresh_token === CLIENT.refresh));
      if (!ok) return { status: 400, json: { error: 'invalid_grant', error_description: b.client_secret !== CLIENT.secret ? 'invalid client credentials' : 'expired access/refresh token' } };
      tokens += 1;
      const token = `00Drecorded!token${tokens}`;
      valid.add(token);
      return { json: { access_token: token, instance_url: INSTANCE, id: `https://login.salesforce.com/id/00Drecorded/005Rec000000000001`, token_type: 'Bearer', issued_at: String(Date.now()), signature: 'recorded' } };
    }
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!valid.has(token)) return sfError(401, 'INVALID_SESSION_ID', 'Session expired or invalid');
    if (req.path === '/services/data/' || req.path === '/services/data') {
      return { json: ['60.0', '61.0', '62.0'].map((v) => ({ label: 'Recorded', url: `/services/data/v${v}`, version: v })) };
    }
    let m = /^\/services\/data\/v(\d+\.0)\/sobjects\/?$/.exec(req.path);
    if (m) {
      return { json: { encoding: 'UTF-8', maxBatchSize: 200, sobjects: Object.entries(OBJECTS).map(([name, def]) => ({ name, label: name, custom: !!def.custom, queryable: def.queryable !== false, retrieveable: true, deprecatedAndHidden: false, urls: { describe: `/services/data/v${m[1]}/sobjects/${name}/describe` } })) } };
    }
    m = /^\/services\/data\/v\d+\.0\/sobjects\/(\w+)\/describe$/.exec(req.path);
    if (m) {
      const def = OBJECTS[m[1]];
      if (!def) return sfError(404, 'NOT_FOUND', 'The requested resource does not exist');
      return { json: { name: m[1], custom: !!def.custom, queryable: def.queryable !== false, fields: def.fields } };
    }
    m = /^\/services\/data\/(v\d+\.0)\/(query|queryAll)(?:\/([\w-]+))?$/.exec(req.path);
    if (m) {
      let rows;
      const [, version, endpoint, locator] = m;
      if (locator) {
        rows = cursors.get(locator);
        if (!rows) return sfError(400, 'INVALID_QUERY_LOCATOR', 'invalid query locator');
      } else {
        const q = parseSoql(req.query.get('q') || '');
        if (!q || !OBJECTS[q.object]) return sfError(400, 'MALFORMED_QUERY', `unexpected query: ${req.query.get('q')}`);
        const known = new Set(OBJECTS[q.object].fields.map((x) => x.name));
        const bad = q.fields.find((x) => !known.has(x));
        if (bad) return sfError(400, 'INVALID_FIELD', `No such column '${bad}' on entity '${q.object}'.`);
        if (q.fields.some((x) => ['address', 'base64'].includes(OBJECTS[q.object].fields.find((y) => y.name === x).type))) return sfError(400, 'MALFORMED_QUERY', 'compound or base64 field in a bulk query');
        rows = data[q.object].filter((r) => endpoint === 'queryAll' || !r.IsDeleted);
        if (q.whereField) rows = rows.filter((r) => Date.parse(r[q.whereField].replace('+0000', 'Z')) >= Date.parse(q.since));
        if (q.orderBy) rows = [...rows].sort((a, b) => (a[q.orderBy] < b[q.orderBy] ? -1 : a[q.orderBy] > b[q.orderBy] ? 1 : a.Id < b.Id ? -1 : 1));
        rows = rows.map((r) => Object.fromEntries([['attributes', r.attributes], ...q.fields.map((x) => [x, r[x]])]));
      }
      const page = rows.slice(0, 2000);
      const rest = rows.slice(2000);
      let next;
      if (rest.length) {
        const id = `01gRec${cursors.size + 1}-2000`;
        cursors.set(id, rest);
        next = `/services/data/${version}/${endpoint}/${id}`;
      }
      return { json: { totalSize: rows.length, done: !rest.length, ...(next ? { nextRecordsUrl: next } : {}), records: page } };
    }
    return sfError(404, 'NOT_FOUND', 'The requested resource does not exist');
  };

  return {
    instance: INSTANCE,
    client: CLIENT,
    handler,
    // An account renamed, a contact deleted, two new opportunities.
    advance: () => {
      const now = Date.now() - 60000;
      const acc = data.Account[4];
      acc.Name = 'Account 5 (renamed)';
      acc.LastModifiedDate = sfTime(now);
      acc.SystemModstamp = sfTime(now);
      const con = data.Contact[9];
      con.IsDeleted = true;
      con.SystemModstamp = sfTime(now);
      for (let j = 1; j <= 2; j += 1) data.Opportunity.push(makeRecord('Opportunity', OBJECTS.Opportunity.count + j, now - 10000 + j));
    },
    expireTokens: () => valid.clear(),
    reset: () => {
      data = build();
    },
  };
};

module.exports = { createSalesforceApi, OBJECTS, INSTANCE, CLIENT };
