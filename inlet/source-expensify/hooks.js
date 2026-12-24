'use strict';
// Code the Expensify config cannot say on its own.
//
// Expensify's Integration Server takes one POST
// (https://integrations.expensify.com/Integration-Server/ExpensifyIntegrations)
// with a form field requestJobDescription, a JSON job that carries the
// partner credentials, and answers HTTP 200 with a responseCode of its own.
//
// expensifyJob(type, config), a template function: the JSON of a "get" job
// for the policy list.
// policyRecords, the records of that answer, or the error it reports.
// readReports and readExpenses, the read of the reports and expenses
// streams: reports are not listed by the API but exported to a file through a
// FreeMarker template, so each read runs a "file" job (reports created on or
// after the start, one JSON object per line from the template below) and
// then a "download" job for the file it names.

const URL = 'https://integrations.expensify.com/Integration-Server/ExpensifyIntegrations';

const credentials = (config) => ({ partnerUserID: String(config.partner_user_id || '').trim(), partnerUserSecret: String(config.partner_user_secret || '').trim() });

const expensifyJob = (type, config) => JSON.stringify({ type: 'get', credentials: credentials(config), inputSettings: { type, adminOnly: false } });

const failure = (body) => {
  const code = Number(body.responseCode);
  const out = new Error(`Expensify refused the request (${code}: ${body.responseMessage || 'error'})${code === 407 ? '. Check the partner user ID and secret (expensify.com/tools/integrations).' : ''}`);
  if (code === 407 || code === 401 || code === 403) out.failureType = 'config_error';
  return out;
};

const policyRecords = (body) => {
  if (!body || typeof body !== 'object') throw new Error(`Expensify sent an answer that is not JSON: ${String(body).slice(0, 200)}`);
  if (body.responseCode !== undefined && Number(body.responseCode) !== 200) throw failure(body);
  return body.policyList || [];
};

const q = (v) => `\${(${v}!"")?json_string}`;
const n = (v) => `\${(${v}!0)?c}`;
const REPORT = `{"reportID":"${q('report.reportID')}","reportName":"${q('report.reportName')}","status":"${q('report.status')}","total":${n('report.total')},"currency":"${q('report.currency')}","policyID":"${q('report.policyID')}","policyName":"${q('report.policyName')}","accountEmail":"${q('report.accountEmail')}","managerEmail":"${q('report.managerEmail')}","created":"${q('report.created')}","submitted":"${q('report.submitted')}","approved":"${q('report.approved')}","reimbursed":"${q('report.reimbursed')}"}`;
const EXPENSE = `{"transactionID":"${q('expense.transactionID')}","reportID":"${q('report.reportID')}","merchant":"${q('expense.merchant')}","amount":${n('expense.amount')},"currency":"${q('expense.currency')}","convertedAmount":${n('expense.convertedAmount')},"category":"${q('expense.category')}","tag":"${q('expense.tag')}","comment":"${q('expense.comment')}","created":"${q('expense.created')}","inserted":"${q('expense.inserted')}","billable":"${q('expense.billable')}","reimbursable":"${q('expense.reimbursable')}","receiptID":"${q('expense.receiptID')}","reportCreated":"${q('report.created')}"}`;
const TEMPLATES = {
  reports: `<#list reports as report>${REPORT}\n</#list>`,
  expenses: `<#list reports as report><#list report.transactionList as expense>${EXPENSE}\n</#list></#list>`,
};

const post = async (http, job, extra, signal) => {
  const res = await http.request({ method: 'POST', url: URL, form: { requestJobDescription: JSON.stringify(job), ...extra }, retries: 3, signal });
  const body = res.body;
  if (body && typeof body === 'object' && body.responseCode !== undefined && Number(body.responseCode) !== 200) throw failure(body);
  return body;
};

const lines = (body) => {
  if (body && typeof body === 'object') return [body]; // a one-line file reads as JSON
  return String(body || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l));
};

const readExport = (kind) => async function* read({ config, start, signal, http }) {
  const job = {
    type: 'file',
    credentials: credentials(config),
    onReceive: { immediateResponse: ['returnRandomFileName'] },
    inputSettings: { type: 'combinedReportData', filters: { startDate: String(start || '2000-01-01').slice(0, 10) } },
    outputSettings: { fileExtension: 'txt' },
  };
  const fileName = String(await post(http, job, { template: TEMPLATES[kind] }, signal)).trim();
  if (!/^[\w.-]+$/.test(fileName)) throw new Error(`Expensify did not name an export file: ${fileName.slice(0, 200)}`);
  const file = await post(http, { type: 'download', credentials: credentials(config), fileName, fileSystem: 'integrationServer' }, {}, signal);
  for (const record of lines(file)) yield record;
};

module.exports = { expensifyJob, policyRecords, readReports: readExport('reports'), readExpenses: readExport('expenses'), TEMPLATES };
