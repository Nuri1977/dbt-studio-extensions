'use strict';
// Recorded Flutterwave REST API (v3) for the tests, written by hand in the
// shape of Flutterwave's API reference (developer.flutterwave.com); NOT
// captured from a real account. Every name in it is made up.
//
// Bearer secret key. Lists answer { status, message, data, meta: { page_info:
// { total, current_page, total_pages } } }, 10 records a page, and take page;
// /transactions also takes from and to (days). Errors are
// { status: 'error', message }; one 429.

const ORIGIN = 'https://api.flutterwave.com';
const KEY = 'FLWSECK_TEST-recorded-X';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createFlutterwaveApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const tx = [];
  const add = (k) => tx.push({ id: 500000 + k, tx_ref: `ref-${k}`, flw_ref: `FLW-${k}`, amount: 1000 + k, charged_amount: 1014 + k, app_fee: 14, merchant_fee: 0, currency: k % 3 ? 'NGN' : 'KES', status: k % 8 ? 'successful' : 'failed', payment_type: 'card', processor_response: 'Approved', narration: 'Order', ip: '203.0.113.9', account_id: 77, customer: { id: 900 + k, email: `payer${k}@mail.example` }, card: { last_4digits: '4242', type: 'VISA' }, meta: null, created_at: iso(T0 + k * 6 * HOUR) });
  for (let k = 0; k < 45; k += 1) add(k);
  const transfers = [0, 1, 2].map((k) => ({ id: 3000 + k, reference: `tr-${k}`, account_number: '0690000031', bank_code: '044', bank_name: 'ACCESS BANK NIGERIA', full_name: `Vendor ${k}`, amount: 5000, fee: 26.9, currency: 'NGN', debit_currency: 'NGN', status: 'SUCCESSFUL', narration: 'Payout', complete_message: 'Successful', is_approved: 1, created_at: iso(T0 + k * 24 * HOUR) }));
  const subs = [{ id: 41, subaccount_id: 'RS_ABC', account_number: '0690000032', account_bank: '044', bank_name: 'ACCESS BANK NIGERIA', business_name: 'Partner Ltd', full_name: 'Partner Ltd', country: 'NG', split_type: 'percentage', split_value: 0.1, meta: [], created_at: iso(T0) }];
  const page = (rows, q) => {
    const p = Number(q.get('page') || 1);
    const pages = Math.max(1, Math.ceil(rows.length / 10));
    return { json: { status: 'success', message: 'Fetched', data: rows.slice((p - 1) * 10, p * 10), meta: { page_info: { total: rows.length, current_page: p, total_pages: pages } } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { status: 'error', message: 'Invalid authorization key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 'error', message: 'Too many requests' } };
    if (req.path === '/v3/balances') return { json: { status: 'success', data: [{ currency: 'NGN', available_balance: 1000 }, { currency: 'KES', available_balance: 0 }] } };
    if (req.path === '/v3/transactions') {
      const from = req.query.get('from') || '0000';
      return page(tx.filter((t) => t.created_at.slice(0, 10) >= from), req.query);
    }
    if (req.path === '/v3/transfers') return page(transfers, req.query);
    if (req.path === '/v3/subaccounts') return page(subs, req.query);
    return { status: 404, json: { status: 'error', message: 'Not found' } };
  };
  return { key: KEY, handler, advance: () => add(45) };
};

module.exports = { createFlutterwaveApi, ORIGIN };
