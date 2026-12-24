'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createZuoraApi, ORIGIN } = require('./recorded/zuoraApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { endpoint: 'rest.na.zuora.com', client_id: 'id', client_secret: 'secret', start_date: '2025-01-01' };
const STREAMS = ['accounts', 'contacts', 'subscriptions', 'rate_plans', 'rate_plan_charges', 'products', 'product_rate_plans', 'product_rate_plan_charges', 'invoices', 'invoice_items', 'credit_memos', 'payments', 'refunds', 'usages'];
const WHOLE = STREAMS.slice(0, 8);
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createZuoraApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the REST endpoint picks the host; every documented endpoint is offered', () => {
  assert.deepEqual(definition.spec.properties.endpoint.enum, ['rest.na.zuora.com', 'rest.zuora.com', 'rest.eu.zuora.com', 'rest.ap.zuora.com', 'rest.sandbox.na.zuora.com', 'rest.apisandbox.zuora.com', 'rest.sandbox.eu.zuora.com', 'rest.test.zuora.com', 'rest.test.eu.zuora.com', 'rest.test.ap.zuora.com']);
  assert.equal(definition.requester.base, '{{ vars.base }}');
  assert.equal(varsOf({ endpoint: 'rest.eu.zuora.com' }).base, 'https://rest.eu.zuora.com');
  assert.equal(varsOf({ endpoint: 'rest.apisandbox.zuora.com' }).base, 'https://rest.apisandbox.zuora.com');
  assert.equal(varsOf({}).base, 'https://rest.na.zuora.com');
});

test('sign-in: OAuth client credentials in the form body at /oauth/token, trimmed; the secret kept as a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'client_credentials', tokenUrl: '{{ vars.base }}/oauth/token', clientId: '{{ vars.client_id }}', clientSecret: '{{ vars.client_secret }}', sendAs: 'body' });
  const v = varsOf({ client_id: ' abc ', client_secret: '\tdef\n' });
  assert.deepEqual([v.client_id, v.client_secret], ['abc', 'def']);
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.notEqual(definition.spec.properties.client_id.secret, true);
  assert.deepEqual(definition.spec.required, ['endpoint', 'client_id', 'client_secret']);
});

test('Multi-entity: Zuora-Entity-Ids only when an entity is given', () => {
  assert.deepEqual(definition.requester.headers, { 'Zuora-Entity-Ids': '{{ vars.entity }}' });
  assert.equal(varsOf({ entity_ids: ' 11e643f4-a3ee-8bad-b061-0025904c756d ' }).entity, '11e643f4-a3ee-8bad-b061-0025904c756d');
  assert.equal(varsOf({ entity_ids: '' }).entity, null, 'a null header is not sent');
  assert.equal(varsOf({}).entity, null);
});

test('error text: Zuora\'s reasons, a message, or an OAuth error', () => {
  const [reasons, message, description, error] = definition.requester.error;
  assert.equal(expr.render(reasons, { response: { success: false, reasons: [{ code: 50000040, message: 'pageSize must be between 1 and 99' }] } }), 'pageSize must be between 1 and 99');
  assert.equal(expr.render(reasons, { response: { reasons: [{ message: 'a' }, { message: 'b' }] } }), 'a; b');
  assert.equal(expr.render(reasons, { response: {} }), null);
  assert.equal(expr.render(message, { response: { message: 'Authentication error' } }), 'Authentication error');
  assert.equal(expr.render(description, { response: { error: 'invalid_client', error_description: 'Bad client credentials' } }), 'Bad client credentials');
  assert.equal(expr.render(error, { response: { error: 'invalid_client' } }), 'invalid_client');
});

test('every stream reads one object query and is incremental on updated_date, oldest first', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const s of streams) {
    assert.equal(s.def.request.path, `/object-query/${s.name.replace(/_/g, '-')}`, s.name);
    assert.equal(s.def.records, 'data');
    assert.equal(s.def.primaryKey, 'id');
    assert.equal(s.def.dedupe, true);
    assert.equal(s.def.incremental.cursor, 'updated_date');
    assert.equal(s.def.incremental.sorted, true);
    assert.equal(s.def.request.query['sort[]'], 'updateddate.ASC');
    assert.deepEqual(s.def.columns.updated_date, { type: 'timestamp', from: 'updatedDate' });
  }
});

test('the start date: billing documents, payments and usage from it; customers, subscriptions and the catalog whole', async () => {
  const streams = await source().streams(config);
  const vars = varsOf(config);
  for (const s of streams) {
    const start = expr.render(s.def.incremental.start, { config, vars });
    assert.equal(start, WHOLE.includes(s.name) ? '2000-01-01' : '2025-01-01', s.name);
  }
  assert.equal(varsOf({}).start, '2000-01-01', 'no start date: everything');
});

test('the filter: updateddate.GE with Zuora\'s time format, from the start or the saved cursor', async () => {
  const [accounts] = await source().streams(config);
  const filter = accounts.def.request.query['filter[]'];
  assert.equal(expr.render(filter, { start: '2025-01-01' }), 'updateddate.GE:2025-01-01T00:00:00Z');
  assert.equal(expr.render(filter, { start: '2026-12-01T08:00:05.000Z' }), 'updateddate.GE:2026-12-01T08:00:05Z');
  assert.equal(expr.render(filter, { start: '2026-12-01T08:00:05.123Z' }), 'updateddate.GE:2026-12-01T08:00:05Z', 'whole seconds, never later than the cursor');
});

test('paging: 99 a page (Zuora\'s most) and the nextPage cursor', async () => {
  const streams = await source().streams(config);
  for (const s of streams) {
    assert.deepEqual(s.def.paginate, { type: 'token', token: '{{ response.nextPage }}' });
    assert.equal(s.def.request.query.pageSize, 99);
    assert.equal(s.def.request.query.cursor, '{{ page.token }}');
  }
  assert.equal(expr.render(streams[0].def.request.query.cursor, { page: { token: null } }), null, 'no cursor on the first page');
});

test('rows: camelCase fields to snake_case columns, days and times, a payment\'s effective date', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const a = by.accounts.toRow({ id: 'a1', accountNumber: 'A00000001', billCycleDay: 1, mrr: 99, autoPay: true, lastInvoiceDate: '2025-01-05', createdDate: '2024-07-26T02:55:48Z', updatedDate: '2024-07-26T02:56:36Z' }, {});
  assert.deepEqual([a.id, a.account_number, a.bill_cycle_day, a.mrr, a.auto_pay, a.last_invoice_date, a.updated_date, a.crm_id], ['a1', 'A00000001', 1, 99, true, '2025-01-05', '2024-07-26T02:56:36.000Z', null]);
  const s = by.subscriptions.toRow({ id: 's1', name: 'A-S00000001', cMRR: 120, isLatestVersion: true, termEndDate: '2026-01-01' }, {});
  assert.deepEqual([s.name, s.cmrr, s.is_latest_version, s.term_end_date], ['A-S00000001', 120, true, '2026-01-01']);
  const c = by.rate_plan_charges.toRow({ id: 'c1', uOM: 'Each', mRR: 10, tCV: 120, dMRC: 10, dTCV: 120 }, {});
  assert.deepEqual([c.uom, c.mrr, c.tcv, c.dmrc, c.dtcv], ['Each', 10, 120, 10, 120]);
  assert.equal(by.products.toRow({ id: 'p1', sKU: 'SKU-1' }, {}).sku, 'SKU-1');
  const p = by.payments.toRow({ id: 'p1', paymentNumber: 'P-00000028', effectiveDate: '2025-03-04 00:00:00' }, {});
  assert.deepEqual([p.payment_number, p.effective_date], ['P-00000028', '2025-03-04']);
  assert.equal(by.payments.toRow({ id: 'p2' }, {}).effective_date, null);
  assert.equal(by.refunds.toRow({ id: 'r1', referenceID: 're_1' }, {}).reference_id, 're_1');
  const u = by.usages.toRow({ id: 'u1', startDateTime: '2025-01-01T00:00:00Z', quantity: 12.5 }, {});
  assert.deepEqual([u.start_date_time, u.quantity], ['2025-01-01T00:00:00.000Z', 12.5]);
});

test('Test source: signed in, refused client and bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { endpoint: 'rest.eu.zuora.com', client_id: api.clientId, client_secret: api.clientSecret };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Zuora (rest.eu.zuora.com); accounts can be read.');
    const [tok, q] = server.requests;
    assert.equal(tok.path, '/oauth/token');
    assert.equal(tok.method, 'POST');
    assert.deepEqual(tok.body, { grant_type: 'client_credentials', client_id: api.clientId, client_secret: api.clientSecret });
    assert.equal(q.path, '/object-query/accounts');
    assert.equal(q.query.get('pageSize'), '1');
    assert.equal(q.headers.authorization, 'Bearer recorded-zuora-token-0001');
    assert.equal(q.headers['zuora-entity-ids'], undefined, 'no entity header without an entity');
    const refused = await source().check({ ...cfg, client_secret: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.equal(refused.connectionStatus.message, 'Zuora (rest.eu.zuora.com) refused the client ID and secret (Bad client credentials). An OAuth client works only on the tenant it was made in: check the REST endpoint, the client ID and the secret.');
    const noSecret = await source().check({ ...cfg, client_secret: ' ' });
    assert.match(noSecret.connectionStatus.message, /Paste the OAuth client's secret/);
    const noId = await source().check({ ...cfg, client_id: '' });
    assert.match(noId.connectionStatus.message, /Paste the client ID of a Zuora OAuth client/);
    api.needEntity();
    const entity = await source().check({ ...cfg, entity_ids: api.entity });
    assert.equal(entity.connectionStatus.status, 'SUCCEEDED', entity.connectionStatus.message);
    assert.equal(server.requests[server.requests.length - 1].headers['zuora-entity-ids'], api.entity);
  });
});

test('the recorded API answers like Zuora: a token first, page sizes, required filters, cursors, the filter syntax', () => {
  const api = createZuoraApi();
  const post = (body, headers = {}) => api.handler({ method: 'POST', path: '/oauth/token', query: new URLSearchParams(), headers, body });
  assert.equal(post({ grant_type: 'client_credentials', client_id: api.clientId, client_secret: 'x' }).status, 401);
  const { access_token: token } = post({ grant_type: 'client_credentials', client_id: api.clientId, client_secret: api.clientSecret }).json;
  const get = (p, q = {}, headers = { authorization: `Bearer ${token}` }) => api.handler({ method: 'GET', path: p, query: new URLSearchParams(q), headers });
  assert.equal(get('/object-query/accounts', {}, {}).status, 401, 'the token is needed');
  assert.equal(get('/object-query/accounts').json.data.length, 10, '10 a page when pageSize is not sent');
  assert.equal(get('/object-query/accounts', { pageSize: '100' }).status, 400, 'pageSize at most 99');
  assert.equal(get('/object-query/invoice-items', { pageSize: '99' }).status, 400, 'invoice items need a filter');
  assert.equal(get('/object-query/rate-plan-charges', { pageSize: '99' }).status, 400, 'rate plan charges need a filter');
  const first = get('/object-query/invoices', { pageSize: '99', 'filter[]': 'updateddate.GE:2025-01-01T00:00:00Z', 'sort[]': 'updateddate.ASC' });
  assert.equal(first.json.data.length, 99);
  assert.ok(first.json.nextPage);
  assert.ok(Date.parse(first.json.data[0].updatedDate) < Date.parse(first.json.data[1].updatedDate), 'oldest first');
  assert.equal(get('/object-query/invoices', { pageSize: '99', cursor: first.json.nextPage }).status, 400, 'a cursor belongs to its own query');
  assert.equal(get('/object-query/accounts').status, 429, 'the seventh query is rate limited');
  assert.equal(get('/object-query/invoices', { 'filter[]': 'updateddate.GE:2025-01-01' + 'T00:00:00.000+01:00' }).status, 400, 'times as 2024-01-01T00:00:00Z');
  assert.equal(get('/object-query/accounts', { 'filter[]': 'currency.IN:[EUR,GBP]', pageSize: '99' }).json.data.length, 99);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-zuora'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-zuora', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
