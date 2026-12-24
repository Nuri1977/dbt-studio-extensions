'use strict';
// Recorded Expensify Integration Server for the tests, written by hand in the
// shape of Expensify's own documentation (integrations.expensify.com); NOT
// captured from a real account. Every name and amount in it is made up.
//
// POST https://integrations.expensify.com/Integration-Server/ExpensifyIntegrations
// with a form field requestJobDescription (JSON). A "get" job for the
// policyList answers { policyList, responseCode: 200 }; a "file" job with a
// template and filters.startDate answers the name of the export file; a
// "download" job answers the file. Refused credentials are HTTP 200 with
// { responseCode: 407, responseMessage }; one 429 on the way. This server
// does not run FreeMarker: it writes what the connector's templates ask for
// (one JSON object per report, or per expense, a line) from its own data.

const ORIGIN = 'https://integrations.expensify.com';
const ID = 'aa_recorded_acme_example';
const SECRET = 'recorded0expensify0secret0000000000000000';
const HOUR = 3600000;
const DAY = 24 * HOUR;

const ts = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createExpensifyApi = () => {
  let calls = 0;
  let files = 0;
  const stored = new Map();
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const policies = [
    { id: 'F0A1B2C3D4E5F607', name: 'Acme Inc', type: 'corporate', role: 'admin', owner: 'finance@acme.example', outputCurrency: 'USD' },
    { id: '1A2B3C4D5E6F7A8B', name: 'Acme Travel', type: 'team', role: 'admin', owner: 'finance@acme.example', outputCurrency: 'EUR' },
  ];
  const report = (k, t) => ({ reportID: String(80000000 + k), reportName: `Expenses ${day(t)}`, status: ['Approved', 'Reimbursed', 'Processing', 'Open'][k % 4], total: 0, currency: 'USD', policyID: policies[k % 2].id, policyName: policies[k % 2].name, accountEmail: `e${k % 15}@acme.example`, managerEmail: 'finance@acme.example', created: ts(t), submitted: k % 4 === 3 ? '' : ts(t + HOUR), approved: k % 4 < 2 ? ts(t + 2 * HOUR) : '', reimbursed: k % 4 === 1 ? ts(t + DAY) : '', transactionList: [] });
  // 120 reports, one a day (the oldest 120 days ago), with three expenses
  // each.
  const reports = Array.from({ length: 120 }, (_, k) => report(k, MIDNIGHT - (120 - k) * DAY + 9 * HOUR));
  const expense = (r, k, j) => ({ transactionID: `${7000000000 + k * 10 + j}`, merchant: `Merchant ${j}`, amount: 1250 + j * 100, currency: 'USD', convertedAmount: 1250 + j * 100, category: ['Meals', 'Travel', 'Office'][j], tag: j === 1 ? 'Sales' : '', comment: k === 0 && j === 0 ? 'Lunch "team" meeting' : '', created: r.created.slice(0, 10), inserted: r.created, billable: j === 1 ? 'true' : 'false', reimbursable: 'true', receiptID: j === 2 ? '' : String(500000 + k) });
  reports.forEach((r, k) => {
    r.transactionList = [0, 1, 2].map((j) => expense(r, k, j));
    r.total = r.transactionList.reduce((s, e) => s + e.amount, 0);
  });

  const reply = (body) => ({ json: body });
  const handler = (req) => {
    calls += 1;
    if (req.method !== 'POST' || req.path !== '/Integration-Server/ExpensifyIntegrations') return { status: 404, text: 'Not Found' };
    let job;
    try {
      job = JSON.parse((req.body || {}).requestJobDescription);
    } catch {
      return reply({ responseCode: 410, responseMessage: 'Invalid requestJobDescription' });
    }
    const c = job.credentials || {};
    if (c.partnerUserID !== ID || c.partnerUserSecret !== SECRET) return reply({ responseCode: 407, responseMessage: 'Authentication error' });
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, text: 'Too many requests' };
    if (job.type === 'get' && job.inputSettings && job.inputSettings.type === 'policyList') return reply({ policyList: policies, responseCode: 200 });
    if (job.type === 'file') {
      const template = (req.body || {}).template || '';
      const start = job.inputSettings && job.inputSettings.filters && job.inputSettings.filters.startDate;
      if (!/^\d{4}-\d\d-\d\d$/.test(start || '') || !template.includes('<#list reports as report>')) return reply({ responseCode: 410, responseMessage: 'Invalid job in the recorded API' });
      const picked = reports.filter((r) => r.created.slice(0, 10) >= start);
      const keys = (s) => [...s.matchAll(/"(\w+)":/g)].map((m) => m[1]);
      let out;
      if (template.includes('report.transactionList')) {
        const fields = keys(template);
        out = picked.flatMap((r) => r.transactionList.map((e) => JSON.stringify(Object.fromEntries(fields.map((f) => [f, f === 'reportID' ? r.reportID : f === 'reportCreated' ? r.created : e[f]])))));
      } else {
        const fields = keys(template);
        out = picked.map((r) => JSON.stringify(Object.fromEntries(fields.map((f) => [f, r[f]]))));
      }
      files += 1;
      const name = `exportRecorded${files}.txt`;
      stored.set(name, out.join('\n') + (out.length ? '\n' : ''));
      return { text: name };
    }
    if (job.type === 'download') {
      if (!stored.has(job.fileName)) return reply({ responseCode: 404, responseMessage: 'File not found' });
      return { headers: { 'content-type': 'text/plain' }, text: stored.get(job.fileName) };
    }
    return reply({ responseCode: 410, responseMessage: `Unknown job type ${job.type}` });
  };

  return {
    id: ID,
    secret: SECRET,
    handler,
    // Yesterday's report is approved, and a report from today.
    advance: () => {
      Object.assign(reports[119], { status: 'Approved', approved: ts(Date.now() - HOUR) });
      const r = report(120, MIDNIGHT + 1000);
      r.transactionList = [0, 1, 2].map((j) => expense(r, 120, j));
      r.total = 4050;
      reports.push(r);
    },
  };
};

module.exports = { createExpensifyApi, ORIGIN };
