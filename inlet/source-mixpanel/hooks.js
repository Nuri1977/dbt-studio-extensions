'use strict';
// Code the Mixpanel config cannot say on its own. The Raw Event Export API
// answers with newline-delimited JSON (one event per line), not one JSON
// document, so the events stream reads its records through parseExport.
// Mixpanel writes profile and cohort times without a time zone (they are
// UTC), so utc() marks them as UTC before they become timestamps.

const crypto = require('node:crypto');

// One event a line. The core hands over the text, or an object when the
// answer happened to be a single line; an empty day is an empty answer.
const parseExport = (body) => {
  if (body === null || body === undefined || body === '') return [];
  const lines = typeof body === 'string' ? body.split('\n') : [].concat(body).map((event) => JSON.stringify(event));
  const out = [];
  for (const line of lines) {
    const text = line.trim();
    if (!text) continue; // eslint-disable-line no-continue
    let event;
    try {
      event = JSON.parse(text);
    } catch (error) {
      throw new Error(`Mixpanel's export answered a line that is not JSON: ${text.slice(0, 120)}`);
    }
    const properties = event.properties || {};
    // $insert_id is Mixpanel's own de-duplication key; events sent without
    // one get a key made from the whole line.
    const key = properties.$insert_id || crypto.createHash('sha1').update(text).digest('hex');
    out.push({ ...event, properties, insert_id: String(key) });
  }
  return out;
};

// '2024-03-01T10:00:00' or '2024-03-01 10:00:00' -> '2024-03-01T10:00:00Z';
// a time that names its zone, a number or nothing stays as it is.
const utc = (value) => {
  if (typeof value !== 'string' || !value.trim()) return value ?? null;
  const text = value.trim();
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(:\d{2}(\.\d+)?)?)$/.exec(text);
  return m ? `${m[1]}T${m[2]}Z` : text;
};

module.exports = { parseExport, utc };
