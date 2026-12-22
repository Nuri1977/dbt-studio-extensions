'use strict';
// Recorded Braintree GraphQL API for the tests: a gateway with three merchant
// accounts, transactions, refunds, disputes, customers and subscriptions, in
// the shape of Braintree's GraphQL reference, served the way the API answers:
// POST /graphql with a query and variables, Basic auth with the public and
// private key, a Braintree-Version header (date), the top-level search
// queries (transactions, refunds, disputes, customers,
// recurringBillingSubscriptions) with an input and Relay paging (first at
// most 50, after, edges/node, pageInfo), createdAt ranges as
// greaterThanOrEqualTo / lessThanOrEqualTo, disputes found by the
// effectiveDate of a status event, errors as an `errors` list with
// extensions.errorClass (HTTP 200, or 401 for a refused key), and one 429.
// The test server reads only the parts of each query it needs.
// Not captured from a real account; the data was written from the API's
// documented shape.

const PUBLIC_KEY = 'recorded-braintree-public-key';
const PRIVATE_KEY = 'recorded-braintree-private-key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString().replace('Z', '000Z'); // microseconds, as Braintree writes them
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const gid = (kind, n) => Buffer.from(`${kind}_${String(n).padStart(8, '0')}`).toString('base64').replace(/=+$/, '');
const money = (value, currencyCode = 'USD') => ({ value: Number(value).toFixed(2), currencyCode });

const createBraintreeApi = () => {
  const NOW0 = Date.now();
  const TODAY = Math.floor(NOW0 / DAY) * DAY;
  const day = (n) => ymd(TODAY + n * DAY);
  let calls = 0;
  let transactions;
  let refunds;
  let disputes;
  let customers;
  let subscriptions;

  const merchant = { id: 'rosettamerchant', companyName: 'Rosetta Shop' };
  const merchantAccounts = [
    { id: 'rosettashop_usd', currencyCode: 'USD', dbaName: 'Rosetta Shop', status: 'ACTIVE', isDefault: true, accountType: null },
    { id: 'rosettashop_eur', currencyCode: 'EUR', dbaName: 'Rosetta Shop EU', status: 'ACTIVE', isDefault: false, accountType: null },
    { id: 'rosettashop_old', currencyCode: 'USD', dbaName: 'Rosetta Old', status: 'SUSPENDED', isDefault: false, accountType: null },
  ];

  const customer = (k, created) => ({ id: gid('customer', k), legacyId: String(70000000 + k), firstName: `First${k}`, lastName: `Last${k}`, company: k % 5 ? null : `Company ${k}`, email: `customer${k}@example.com`, phoneNumber: k % 3 ? null : '+1 555 0100', fax: null, website: null, createdAt: iso(created), defaultPaymentMethod: k % 4 ? { id: gid('paymentmethod', k), legacyId: `pm${k}` } : null, customFields: k % 7 ? [] : [{ name: 'tier', value: 'gold' }] });

  const snapshot = (k) => {
    if (k % 4 === 3) return { __typename: 'PayPalTransactionDetails', payer: { email: `payer${k}@example.com` } };
    return { __typename: 'CreditCardTransactionDetails', creditCard: { brandCode: ['VISA', 'MASTERCARD', 'AMERICAN_EXPRESS'][k % 3], last4: String(1000 + (k % 9000)).slice(-4) } };
  };

  const statusHistory = (status, created, amount) => {
    const events = [{ status: 'AUTHORIZED', timestamp: iso(created), amount, source: 'API', terminal: false }];
    if (['SUBMITTED_FOR_SETTLEMENT', 'SETTLING', 'SETTLED'].includes(status)) events.unshift({ status: 'SUBMITTED_FOR_SETTLEMENT', timestamp: iso(created + 60000), amount, source: 'API', terminal: false });
    if (['SETTLING', 'SETTLED'].includes(status)) events.unshift({ status: 'SETTLING', timestamp: iso(created + 12 * HOUR), amount, source: 'API', terminal: false });
    if (status === 'SETTLED') events.unshift({ status: 'SETTLED', timestamp: iso(created + 30 * HOUR), amount, source: 'API', terminal: true });
    if (status === 'VOIDED') events.unshift({ status: 'VOIDED', timestamp: iso(created + HOUR), amount, source: 'CONTROL_PANEL', terminal: true });
    if (status === 'PROCESSOR_DECLINED') events.splice(0, events.length, { status: 'PROCESSOR_DECLINED', timestamp: iso(created), amount, source: 'API', terminal: true });
    return events;
  };

  const transaction = (k, created, status) => {
    const eur = k % 6 === 5;
    const amount = money(10 + (k % 40) * 2.5, eur ? 'EUR' : 'USD');
    const age = NOW0 - created;
    const st = status || (k % 25 === 7 ? 'PROCESSOR_DECLINED' : k % 31 === 4 ? 'VOIDED' : age > 2 * DAY ? 'SETTLED' : age > 12 * HOUR ? 'SETTLING' : 'SUBMITTED_FOR_SETTLEMENT');
    const cust = k % 3 === 0 ? null : customers[k % customers.length];
    return {
      id: gid('transaction', k),
      legacyId: `t${String(k).padStart(7, '0')}`,
      createdAt: iso(created),
      status: st,
      amount,
      orderId: `order-${k}`,
      purchaseOrderNumber: null,
      merchantAccountId: eur ? 'rosettashop_eur' : 'rosettashop_usd',
      channel: null,
      source: k % 9 === 0 ? 'RECURRING' : 'API',
      customer: cust ? { id: cust.id, legacyId: cust.legacyId, email: cust.email } : null,
      paymentMethod: cust && cust.defaultPaymentMethod ? { id: cust.defaultPaymentMethod.id, legacyId: cust.defaultPaymentMethod.legacyId } : null,
      paymentMethodSnapshot: snapshot(k),
      processorAuthorizationResponse: st === 'PROCESSOR_DECLINED' ? { legacyCode: '2000', message: 'Do Not Honor' } : { legacyCode: '1000', message: 'Approved' },
      riskData: { decision: 'APPROVE' },
      descriptor: { name: 'ROSETTA*SHOP' },
      discountAmount: k % 8 === 0 ? '1.50' : null,
      surchargeAmount: null,
      disbursementDetails: st === 'SETTLED' ? { date: ymd(created + 2 * DAY), fundsHeld: false, amount } : null,
      refunds: [],
      disputes: [],
      statusHistory: statusHistory(st, created, amount),
      customFields: [],
      paymentInitiatedAt: null,
    };
  };

  const refund = (n, tx, created) => ({
    id: gid('refund', n),
    legacyId: `r${String(n).padStart(7, '0')}`,
    createdAt: iso(created),
    status: NOW0 - created > 2 * DAY ? 'SETTLED' : 'SUBMITTED_FOR_SETTLEMENT',
    amount: money(Number(tx.amount.value) / 2, tx.amount.currencyCode),
    orderId: tx.orderId,
    merchantAccountId: tx.merchantAccountId,
    source: 'CONTROL_PANEL',
    refundedTransaction: { id: tx.id, legacyId: tx.legacyId },
    customer: tx.customer ? { id: tx.customer.id } : null,
    paymentMethodSnapshot: { __typename: tx.paymentMethodSnapshot.__typename },
    processorAuthorizationResponse: { legacyCode: '1000', message: 'Approved' },
    disbursementDetails: null,
    statusHistory: [{ status: 'SUBMITTED_FOR_SETTLEMENT', timestamp: iso(created), amount: tx.amount }],
  });

  const dispute = (j, received, events) => {
    const tx = transactions[20 + j * 7];
    const statusHistoryList = events.map(([status, at]) => ({ status, timestamp: `${at}T10:00:00.000000Z`, effectiveDate: at, disbursementDate: null })).reverse();
    const status = events[events.length - 1][0];
    return {
      id: gid('dispute', j),
      legacyId: `d${String(j).padStart(6, '0')}`,
      type: j % 6 === 5 ? 'RETRIEVAL' : 'CHARGEBACK',
      status,
      caseNumber: `CB-${1000 + j}`,
      referenceNumber: `ref-${j}`,
      createdAt: `${received}T09:00:00.000000Z`,
      receivedDate: received,
      replyByDate: ymd(Date.parse(`${received}T00:00:00Z`) + 14 * DAY),
      responseDeadline: `${ymd(Date.parse(`${received}T00:00:00Z`) + 14 * DAY)}T23:59:59.000000Z`,
      amountDisputed: tx.amount,
      amountWon: status === 'WON' ? tx.amount : money(0, tx.amount.currencyCode),
      protectionLevel: j % 2 ? 'NO_PROTECTION' : 'EFFORTLESS_CBP',
      preDisputeProgram: 'NONE',
      processorResponse: { reason: 'FRAUD', reasonCode: '10.4', reasonDescription: 'Other Fraud - Card Absent Environment' },
      transaction: { id: tx.id, legacyId: tx.legacyId },
      statusHistory: statusHistoryList,
    };
  };

  const subscription = (k) => {
    const created = NOW0 - (100 - k * 2) * DAY;
    const status = k % 10 === 9 ? 'CANCELED' : k % 13 === 12 ? 'PAST_DUE' : 'ACTIVE';
    return {
      id: gid('subscription', k),
      legacyId: `s${k}`,
      status,
      planId: k % 2 ? 'monthly' : 'yearly',
      price: k % 2 ? '9.99' : '99.00',
      balance: status === 'PAST_DUE' ? '9.99' : '0.00',
      billingDayOfMonth: (k % 28) + 1,
      currentBillingCycle: 1 + (k % 4),
      numberOfBillingCycles: null,
      failureCount: status === 'PAST_DUE' ? 2 : 0,
      daysPastDue: status === 'PAST_DUE' ? 5 : null,
      nextBillingPeriodAmount: k % 2 ? '9.99' : '99.00',
      paymentMethodId: gid('paymentmethod', k * 4 + 1),
      merchantAccountId: 'rosettashop_usd',
      transactionIds: [gid('transaction', k * 9)],
      trial: k % 5 ? null : { duration: 14, durationUnit: 'DAY' },
      timeline: { firstBillingDate: ymd(created), nextBillingDate: ymd(NOW0 + ((k % 28) + 1) * DAY), billingPeriodStartDate: ymd(created), billingPeriodEndDate: null, paidThroughDate: ymd(NOW0 + 10 * DAY), createdAt: iso(created), updatedAt: iso(created + DAY) },
    };
  };

  const build = () => {
    customers = Array.from({ length: 180 }, (_, i) => customer(i + 1, NOW0 - (i + 1) * 14 * HOUR));
    // 520 transactions, one every five hours back from now, newest first in k.
    transactions = Array.from({ length: 520 }, (_, i) => transaction(i + 1, NOW0 - (i + 1) * 5 * HOUR));
    // Every tenth transaction half refunded 26 hours later.
    refunds = transactions.filter((t, i) => (i + 1) % 10 === 0).map((tx, n) => {
      const r = refund(n + 1, tx, Date.parse(tx.createdAt) + 26 * HOUR);
      tx.refunds.push({ id: r.id });
      return r;
    });
    disputes = Array.from({ length: 12 }, (_, j) => {
      const received = day(-100 + 8 * j);
      const events = [['OPEN', received]];
      if (j < 8) events.push(['UNDER_REVIEW', ymd(Date.parse(`${received}T00:00:00Z`) + 3 * DAY)]);
      if (j < 5) events.push([j % 2 ? 'LOST' : 'WON', ymd(Date.parse(`${received}T00:00:00Z`) + 20 * DAY)]);
      const d = dispute(j, received, events);
      transactions[20 + j * 7].disputes.push({ id: d.id });
      return d;
    });
    subscriptions = Array.from({ length: 40 }, (_, k) => subscription(k));
  };
  build();

  const inRange = (value, range) => {
    if (!range) return true;
    const t = Date.parse(value);
    if (range.greaterThanOrEqualTo && t < Date.parse(range.greaterThanOrEqualTo)) return false;
    if (range.lessThanOrEqualTo && t > Date.parse(range.lessThanOrEqualTo)) return false;
    return true;
  };
  const byCreated = (rows, input) => rows.filter((r) => inRange(r.createdAt, input.createdAt)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  const connection = (rows, variables, first) => {
    const from = variables.after ? Number(Buffer.from(variables.after, 'base64').toString().split(':')[1]) : 0;
    const nodes = rows.slice(from, from + first);
    const cursor = (i) => Buffer.from(`cursor:${i}`).toString('base64');
    return { edges: nodes.map((node, i) => ({ cursor: cursor(from + i + 1), node })), pageInfo: { hasNextPage: from + first < rows.length, hasPreviousPage: from > 0, startCursor: nodes.length ? cursor(from + 1) : null, endCursor: nodes.length ? cursor(from + nodes.length) : null } };
  };

  const gqlError = (message, errorClass, status = 200) => ({ status, json: { errors: [{ message, locations: [{ line: 1, column: 1 }], path: null, extensions: { errorClass, legacyCode: null } }], extensions: { requestId: 'recorded-request' } } });

  const handler = (req) => {
    if (req.method !== 'POST' || req.path !== '/graphql') return { status: 404, text: 'Not Found' };
    if (req.headers.authorization !== `Basic ${Buffer.from(`${PUBLIC_KEY}:${PRIVATE_KEY}`).toString('base64')}`) return gqlError('Authentication credentials are invalid.', 'AUTHENTICATION', 401);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.headers['braintree-version'] || '')) return gqlError('Braintree-Version header must be a date (YYYY-MM-DD).', 'VALIDATION');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests', extensions: { errorClass: 'RESOURCE_LIMIT' } }] } };
    const { query = '', variables = {} } = req.body || {};
    if (/\bping\b/.test(query)) return { json: { data: { ping: 'pong', viewer: { merchant, user: { name: 'Rosetta Admin', email: 'admin@example.com' } } }, extensions: { requestId: 'recorded-request' } } };
    if (/merchantAccounts \(first: (\d+)/.test(query)) {
      const first = Number(/merchantAccounts \(first: (\d+)/.exec(query)[1]);
      return { json: { data: { viewer: { merchant: { id: merchant.id, merchantAccounts: connection(merchantAccounts, variables, first) } } } } };
    }
    const m = /\{ (\w+) \(input: \$input, first: (\d+), after: \$after\)/.exec(query);
    if (!m) return gqlError('Syntax error', 'VALIDATION');
    const first = Number(m[2]);
    if (first > 50) return gqlError('first must be at most 50', 'VALIDATION');
    const input = variables.input;
    if (!input || typeof input !== 'object') return gqlError('Variable $input of required type was not provided.', 'VALIDATION');
    let rows;
    if (m[1] === 'transactions') rows = byCreated(transactions, input);
    else if (m[1] === 'refunds') rows = byCreated(refunds, input);
    else if (m[1] === 'customers') rows = byCreated(customers, input);
    else if (m[1] === 'disputes') {
      const since = input.effectiveDate && input.effectiveDate.greaterThanOrEqualTo;
      rows = disputes.filter((d) => !since || d.statusHistory.some((e) => e.effectiveDate >= since)).sort((a, b) => a.receivedDate.localeCompare(b.receivedDate));
    } else if (m[1] === 'recurringBillingSubscriptions') rows = subscriptions.filter((s) => !input.status || input.status.includes(s.status));
    else return gqlError(`Field '${m[1]}' doesn't exist on type 'Query'`, 'VALIDATION');
    return { json: { data: { [m[1]]: connection(rows, variables, first) }, extensions: { requestId: 'recorded-request' } } };
  };

  return {
    publicKey: PUBLIC_KEY,
    privateKey: PRIVATE_KEY,
    handler,
    day,
    transactions: () => transactions,
    // 6 new transactions, 2 recent ones settled, 2 new refunds, a new
    // dispute and one won today, 3 new customers, a new subscription and one
    // canceled.
    advance: () => {
      const now = Date.now() - 60000;
      for (let i = 0; i < 6; i += 1) transactions.push(transaction(600 + i, now - i * 1000));
      for (const k of [1, 2]) {
        const tx = transactions[k - 1];
        tx.status = 'SETTLED';
        tx.statusHistory = statusHistory('SETTLED', Date.parse(tx.createdAt), tx.amount);
      }
      refunds.push(refund(100, transactions[2], now - 5000), refund(101, transactions[3], now - 4000));
      const today = day(0);
      disputes.push(dispute(12, today, [['OPEN', today]]));
      const changed = disputes[9];
      changed.status = 'WON';
      changed.amountWon = changed.amountDisputed;
      changed.statusHistory.unshift({ status: 'WON', timestamp: `${today}T08:00:00.000000Z`, effectiveDate: today, disbursementDate: null });
      for (let i = 0; i < 3; i += 1) customers.push(customer(300 + i, now - 3000 + i * 100));
      subscriptions.push(subscription(40));
      subscriptions[0].status = 'CANCELED';
    },
  };
};

module.exports = { createBraintreeApi };
