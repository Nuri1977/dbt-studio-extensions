'use strict';
// Recorded NetSuite REST web services for the tests, written by hand in the
// shape of Oracle NetSuite's own documentation (the OAuth 2.0 client
// credentials flow and the SuiteQL endpoint); NOT captured from a real
// account. Every name and amount in it is made up.
//
// https://1234567.suitetalk.api.netsuite.com/services/rest. The token
// endpoint, /auth/oauth2/v1/token, takes a form with grant_type
// client_credentials and a client_assertion: a JWT signed (PS256 or ES256)
// with the private key of a certificate it knows by kid, with iss the client
// ID, aud the token endpoint and scope rest_webservices. SuiteQL, POST
// /query/v1/suiteql with "prefer: transient", { q } and limit (at most 1000)
// and offset, answers { items, hasMore, count, offset, totalResults } with
// every value as text. This server reads only the table, the
// lastmodifieddate >= TO_TIMESTAMP(...) condition and the column names of a
// query. Errors are { type, title, status, "o:errorDetails": [{ detail }] };
// one 429 on the way.

const crypto = require('node:crypto');

const ORIGIN = 'https://1234567.suitetalk.api.netsuite.com';
const CLIENT_ID = 'recorded0netsuite0client0id0000000000000000000000000000000000000';
const CERT_ID = 'recordedCertificateId00000000000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// NetSuite's own format in the account's zone (UTC here).
const nsTime = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const fail = (status, title, detail) => ({ status, json: { type: 'https://www.rfc-editor.org/rfc/rfc9110.html', title, status, 'o:errorDetails': [{ detail, 'o:errorCode': title.toUpperCase().replace(/ /g, '_') }] } });

const createNetsuiteApi = () => {
  let calls = 0;
  const issued = new Set();
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const base = (t) => ({ datecreated: t - 50 * DAY, createddate: t - 50 * DAY, lastmodifieddate: t });
  const make = {
    customer: (k, t) => ({ id: 100 + k, entityid: `CUST${k}`, companyname: `Customer ${k}`, email: `c${k}@acme.example`, phone: null, isperson: k % 7 ? 'F' : 'T', isinactive: k % 30 === 29 ? 'T' : 'F', currency: 1, subsidiary: 1 + (k % 2), ...base(t) }),
    vendor: (k, t) => ({ id: 3000 + k, entityid: `VEND${k}`, companyname: `Vendor ${k}`, email: `v${k}@acme.example`, phone: null, isinactive: 'F', currency: 1, subsidiary: 1, ...base(t) }),
    employee: (k, t) => ({ id: 5000 + k, entityid: `Employee ${k}`, firstname: `First${k}`, lastname: 'Acme', email: `e${k}@acme.example`, title: k ? null : 'Controller', isinactive: 'F', department: 10 + (k % 3), subsidiary: 1, ...base(t) }),
    item: (k, t) => ({ id: 7000 + k, itemid: `SKU-${k}`, displayname: `Item ${k}`, itemtype: ['InvtPart', 'NonInvtPart', 'Service'][k % 3], description: null, isinactive: 'F', ...base(t) }),
    account: (k, t) => ({ id: 1 + k, acctnumber: String(1000 + k * 10), accountsearchdisplayname: `${1000 + k * 10} Account ${k}`, accttype: ['Bank', 'AcctRec', 'Income', 'Expense', 'AcctPay'][k % 5], isinactive: 'F', parent: null, ...base(t) }),
    transaction: (k, t) => ({ id: 20000 + k, tranid: `INV${10000 + k}`, type: ['CustInvc', 'VendBill', 'CustPymt', 'Journal'][k % 4], trandate: t, status: k % 4 ? 'B' : 'A', entity: k % 4 === 1 ? 3000 + (k % 60) : 100 + (k % 400), currency: 1, foreigntotal: (100 + k).toFixed(2), memo: null, postingperiod: 300 + Math.floor(k / 1000), ...base(t) }),
  };
  // Customers changed every 4 hours, vendors every 12, employees, items and
  // accounts long ago, transactions every 30 minutes (the oldest 104 days
  // ago); the newest two hours before UTC midnight.
  const plan = { customer: [400, 4 * HOUR], vendor: [60, 12 * HOUR], employee: [25, DAY, MIDNIGHT - 30 * DAY], item: [90, HOUR, MIDNIGHT - 20 * DAY], account: [40, HOUR, MIDNIGHT - 300 * DAY], transaction: [5000, 30 * MINUTE] };
  const data = Object.fromEntries(Object.entries(plan).map(([t, [n, step, end]]) => [t, Array.from({ length: n }, (_, k) => make[t](k, end ? end - (n - 1 - k) * step : at(n, step, k)))]));

  const token = (req) => {
    const b = req.body || {};
    if (b.grant_type !== 'client_credentials' || b.client_assertion_type !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer') return { status: 400, json: { error: 'invalid_request' } };
    const [h, p, s] = String(b.client_assertion || '').split('.');
    let header;
    let payload;
    try {
      header = JSON.parse(Buffer.from(h, 'base64url'));
      payload = JSON.parse(Buffer.from(p, 'base64url'));
    } catch {
      return { status: 400, json: { error: 'invalid_request' } };
    }
    const ok = header.alg === 'PS256' && header.kid === CERT_ID && crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(s || '', 'base64url'));
    if (!ok) return { status: 401, json: { error: 'invalid_client' } };
    if (payload.iss !== CLIENT_ID || payload.aud !== `${ORIGIN}/services/rest/auth/oauth2/v1/token` || !payload.scope.includes('rest_webservices') || payload.exp - payload.iat > 3600) return { status: 400, json: { error: 'invalid_grant' } };
    const access = `recorded-netsuite-access-${issued.size + 1}`;
    issued.add(access);
    return { json: { access_token: access, expires_in: '3600', token_type: 'Bearer' } };
  };

  const suiteql = (req) => {
    const q = String((req.body || {}).q || '');
    const limit = Number(req.query.get('limit') || 1000);
    const offset = Number(req.query.get('offset') || 0);
    if (limit > 1000) return fail(400, 'Bad Request', 'Invalid value for limit: must be at most 1000');
    if (/FROM subsidiary/.test(q)) return { json: { links: [], count: 1, hasMore: false, offset: 0, totalResults: 2, items: [{ links: [], id: '1', companyname: 'Acme Holdings' }] } };
    const m = /^SELECT (.+) FROM (\w+) WHERE lastmodifieddate >= TO_TIMESTAMP\('(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)', 'YYYY-MM-DD HH24:MI:SS'\) ORDER BY lastmodifieddate, id$/.exec(q);
    if (!m || !data[m[2]]) return fail(400, 'Bad Request', `Invalid search query in the recorded API: ${q.slice(0, 80)}`);
    const since = Date.parse(`${m[3].replace(' ', 'T')}Z`);
    const rows = data[m[2]].filter((r) => r.lastmodifieddate >= since).sort((a, b) => a.lastmodifieddate - b.lastmodifieddate || a.id - b.id);
    const columns = m[1].split(/,\s*(?![^()]*\))/).map((c) => {
      const as = /AS (\w+)$/.exec(c);
      const fn = /^TO_CHAR\((\w+), '([^']+)'\)/.exec(c);
      return { name: as ? as[1] : c.trim(), field: fn ? fn[1] : c.trim(), format: fn ? fn[2] : null };
    });
    const items = rows.slice(offset, offset + limit).map((r) => {
      const out = { links: [] };
      for (const c of columns) {
        const v = r[c.field];
        if (v === null || v === undefined) continue; // SuiteQL leaves empty fields out
        out[c.name] = c.format ? (c.format === 'YYYY-MM-DD' ? nsTime(v).slice(0, 10) : nsTime(v)) : String(v);
      }
      return out;
    });
    return { json: { links: [], count: items.length, hasMore: offset + limit < rows.length, offset, totalResults: rows.length, items } };
  };

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/services/rest/auth/oauth2/v1/token') return token(req);
    calls += 1;
    const a = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!a || !issued.has(a[1])) return fail(401, 'Unauthorized', 'Invalid login attempt. For more details, see the Login Audit Trail.');
    if (calls === 5) return fail(429, 'Too Many Requests', 'Concurrency limit exceeded');
    if (req.method === 'POST' && req.path === '/services/rest/query/v1/suiteql') {
      if (req.headers.prefer !== 'transient') return fail(400, 'Bad Request', 'The Prefer: transient header is required');
      return suiteql(req);
    }
    return fail(404, 'Not Found', req.path);
  };

  return {
    config: { account_id: '1234567', client_id: CLIENT_ID, certificate_id: CERT_ID, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) },
    handler,
    // An invoice paid and a customer changed; a new vendor bill.
    advance: () => {
      const now = Date.now();
      Object.assign(data.transaction[4996], { status: 'B', lastmodifieddate: now - 30 * MINUTE });
      data.customer[9].lastmodifieddate = now - 20 * MINUTE;
      data.transaction.push(make.transaction(5001, now - 10 * MINUTE));
    },
  };
};

module.exports = { createNetsuiteApi, ORIGIN };
