'use strict';
// Code the Chargify (Maxio Advanced Billing) config cannot say on its own.
//
// unwrap, the records of a list: the API answers a list as an array of
// one-key objects, [{ "customer": { ... } }, { "customer": { ... } }], so each
// record is the value inside its wrapper. Invoices come as
// { "invoices": [...] } and need no hook.

const unwrap = (body) => (Array.isArray(body) ? body : []).map((item) => {
  if (!item || typeof item !== 'object') return null;
  const values = Object.values(item);
  return values.length === 1 && values[0] && typeof values[0] === 'object' ? values[0] : item;
}).filter(Boolean);

module.exports = { unwrap };
