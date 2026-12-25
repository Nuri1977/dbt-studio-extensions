'use strict';
// Code the Matomo config cannot say on its own.
//
// Matomo's Reporting API answers HTTP 200 even for an error, with
// { result: 'error', message }; every hook here turns that into a failed read
// with Matomo's message, so a refused token is not stored as a row.
//
// sites: the websites the token can view, kept to the IDs in the Website IDs
// setting when it is filled in.
// list: a plain list, or an object keyed by ID (older Matomo versions answer
// Goals.getGoals that way), as a list.
// byDate: a report for a range of days (period=day&date=a,b) answers an
// object keyed by day; this gives one row per day (VisitsSummary) or one row
// per day and label (flat Actions or Referrers reports), with the day as
// date. A day with no data is an empty list and gives no row.

const fail = (body) => {
  if (body && typeof body === 'object' && !Array.isArray(body) && body.result === 'error') throw new Error(`Matomo answered: ${body.message || 'an error'}`);
};

const asList = (body) => {
  if (Array.isArray(body)) return body;
  if (body && typeof body === 'object') return Object.values(body);
  return [];
};

const sites = (body, scope) => {
  fail(body);
  const ids = [].concat((scope && scope.vars && scope.vars.ids) || []).map(String).filter(Boolean);
  const all = asList(body);
  return ids.length ? all.filter((s) => ids.includes(String(s.idsite))) : all;
};

const list = (body) => {
  fail(body);
  return asList(body);
};

const byDate = (body) => {
  fail(body);
  const out = [];
  for (const [date, value] of Object.entries(body && typeof body === 'object' && !Array.isArray(body) ? body : {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (Array.isArray(value)) for (const row of value) out.push({ ...row, date });
    else if (value && typeof value === 'object') out.push({ ...value, date });
  }
  return out;
};

module.exports = { sites, list, byDate };
