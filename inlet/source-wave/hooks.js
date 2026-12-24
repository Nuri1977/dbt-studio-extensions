'use strict';
// Code the Wave config cannot say on its own.
//
// waveRecords, the records of a GraphQL answer: Wave answers HTTP 200 with
// { errors: [...] } when a query fails (a refused token, a missing scope, a
// business the token cannot see), which would otherwise read as an empty
// page; this hook turns those into errors. The records are the nodes of the
// stream's connection (data.businesses, or data.business.<connection>).

const CONNECTION = { businesses: null, customers: 'customers', invoices: 'invoices', products: 'products', accounts: 'accounts', vendors: 'vendors' };

const waveRecords = (body, scope) => {
  const errors = body && Array.isArray(body.errors) ? body.errors : [];
  if (errors.length) {
    const first = errors[0] || {};
    const code = first.extensions && first.extensions.code;
    const out = new Error(`Wave refused the query${code ? ` (${code})` : ''}: ${first.message || 'unknown error'}`);
    if (code === 'UNAUTHENTICATED' || code === 'FORBIDDEN' || code === 'NOT_FOUND') out.failureType = 'config_error';
    throw out;
  }
  const data = (body && body.data) || {};
  const name = scope.stream && scope.stream.name;
  const conn = CONNECTION[name] ? (data.business || {})[CONNECTION[name]] : data.businesses;
  return ((conn && conn.edges) || []).map((e) => e && e.node).filter(Boolean);
};

module.exports = { waveRecords };
