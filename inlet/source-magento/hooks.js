'use strict';
// Code the Magento config cannot say on its own, used as template functions:
//
// storeBase(url)    the store's address as pasted ('shop.example.com',
//                   'https://shop.example.com/rest/default/V1/') -> its root
//                   ('https://shop.example.com'), or '' when it is not one.
// utc(value)        Magento writes its times in UTC without a zone
//                   ('2025-01-01 10:00:00'); a time with no zone would be read
//                   as local time, so utc() makes it ISO with a Z.
// mageTime(value)   any time or day -> Magento's own 'YYYY-MM-DD HH:MM:SS' in
//                   UTC, for a searchCriteria filter on updated_at.
// mageError(body)   Magento's error answer ({ message, parameters }) with the
//                   parameters filled in: '%resources' from an object, '%1'
//                   from a list.

const storeBase = (value) => {
  let text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) text = `https://${text.replace(/^\/+/, '')}`;
  let url;
  try {
    url = new URL(text);
  } catch (error) {
    return '';
  }
  if (!url.hostname || (!url.hostname.includes('.') && url.hostname !== 'localhost')) return '';
  // Drop a pasted REST path (/rest, /rest/V1, /rest/default/V1/orders ...),
  // keep a folder the store lives in (https://example.com/shop, /index.php).
  const path = url.pathname.replace(/\/+$/, '').replace(/\/rest(\/.*)?$/i, '').replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
};

const ZONELESS = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?$/;

const utc = (value) => {
  if (typeof value !== 'string') return value ?? null;
  const text = value.trim();
  if (!text || text.startsWith('0000-00-00')) return null;
  const m = ZONELESS.exec(text);
  return m ? `${m[1]}T${m[2]}${m[3] ? m[3].slice(0, 4) : ''}Z` : text;
};

const mageTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  let t;
  if (typeof value === 'number') t = Math.abs(value) < 1e11 ? value * 1000 : value;
  else t = Date.parse(utc(String(value)));
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString().slice(0, 19).replace('T', ' ');
};

const fill = (message, parameters) => {
  if (typeof message !== 'string') return null;
  if (Array.isArray(parameters)) return message.replace(/%(\d+)/g, (all, n) => (parameters[Number(n) - 1] !== undefined ? String(parameters[Number(n) - 1]) : all));
  if (parameters && typeof parameters === 'object') return message.replace(/%([A-Za-z_][A-Za-z0-9_]*)/g, (all, k) => (parameters[k] !== undefined ? String(parameters[k]) : all));
  return message;
};

const mageError = (body) => {
  if (!body || typeof body !== 'object' || typeof body.message !== 'string') return null;
  const main = fill(body.message, body.parameters);
  const more = Array.isArray(body.errors) ? body.errors.map((e) => fill(e && e.message, e && e.parameters)).filter(Boolean) : [];
  return [main, ...more.filter((m) => m !== main)].join('; ');
};

module.exports = { storeBase, utc, mageTime, mageError };
