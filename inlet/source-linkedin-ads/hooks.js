'use strict';
// Code the LinkedIn Ads config cannot say on its own. LinkedIn's Rest.li 2.0
// query syntax writes a day as (year:2025,month:1,day:31), and its analytics
// answers give a day as { year, month, day }:
//
// restliDate turns a day or a time (ISO text) into the query form, and ymd
// turns an answer's day into YYYY-MM-DD.

const restliDate = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return `(year:${d.getUTCFullYear()},month:${d.getUTCMonth() + 1},day:${d.getUTCDate()})`;
};

const ymd = (day) => {
  if (!day || !day.year || !day.month || !day.day) return null;
  return `${String(day.year).padStart(4, '0')}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
};

module.exports = { restliDate, ymd };
