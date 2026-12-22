'use strict';
// Code the Gorgias config cannot say on its own. Gorgias writes its times
// without a zone ('2019-07-05T14:42:00.384938'); they are UTC, but a time
// with no zone would be read as local time, so utc() adds the Z.

// '2019-07-05T14:42:00.384938' -> '2019-07-05T14:42:00.384Z'. A time that
// already names its zone, a number or nothing is returned as it is.
const utc = (value) => {
  if (typeof value !== 'string') return value ?? null;
  const text = value.trim();
  if (!text) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?$/.exec(text);
  return m ? `${m[1]}T${m[2]}${m[3] ? m[3].slice(0, 4) : ''}Z` : text;
};

module.exports = { utc };
