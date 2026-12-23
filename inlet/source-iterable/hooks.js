'use strict';
// Code the Iterable config cannot say on its own. Iterable's data export
// (GET /api/export/data.json) answers with newline-delimited JSON (one
// record a line), not one JSON document, so the export streams read their
// records through parseExport. Exported times look like
// "2026-07-08 19:50:00 +00:00", which parseExport turns into ISO text; and
// exported events carry no ID of their own, so each gets event_key, a hash
// of the record.

const crypto = require('node:crypto');

// The time fields the export writes in Iterable's own format.
const TIME_FIELDS = ['createdAt', 'profileUpdatedAt', 'signupDate', 'updatedAt'];

// '2026-07-08 19:50:00 +00:00' -> '2026-07-08T19:50:00+00:00'; a time
// without a zone is UTC; anything else stays as it is.
const isoTime = (value) => {
  if (typeof value !== 'string') return value ?? null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(value.trim());
  if (!m) return value;
  const zone = !m[3] || m[3] === 'Z' ? 'Z' : m[3].includes(':') ? m[3] : `${m[3].slice(0, 3)}:${m[3].slice(3)}`;
  return `${m[1]}T${m[2]}${zone}`;
};

// JSON with object keys in order, so the same record always hashes the same,
// whatever order Iterable writes its fields in.
const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value === undefined ? null : value);
};

// One record a line. The core hands over the text, or an object when the
// answer happened to be a single line; an empty window is an empty answer.
const parseExport = (body) => {
  if (body === null || body === undefined || body === '') return [];
  const items = typeof body === 'string' ? body.split('\n') : [].concat(body);
  const out = [];
  for (const item of items) {
    let record = item;
    if (typeof item === 'string') {
      const text = item.trim();
      if (!text) continue; // eslint-disable-line no-continue
      try {
        record = JSON.parse(text);
      } catch (error) {
        throw new Error(`Iterable's export answered a line that is not JSON: ${text.slice(0, 120)}`);
      }
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) continue; // eslint-disable-line no-continue
    const key = crypto.createHash('sha1').update(canonical(record)).digest('hex');
    const row = { ...record, event_key: key };
    for (const field of TIME_FIELDS) if (field in row) row[field] = isoTime(row[field]);
    out.push(row);
  }
  return out;
};

// An ISO time as Iterable's export wants it: 'yyyy-MM-dd HH:mm:ss +00:00'.
const exportTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = typeof value === 'number' ? value * (value < 1e11 ? 1000 : 1) : Date.parse(value);
  if (!Number.isFinite(t)) return null;
  return `${new Date(t).toISOString().slice(0, 19).replace('T', ' ')} +00:00`;
};

module.exports = { parseExport, exportTime, isoTime };
