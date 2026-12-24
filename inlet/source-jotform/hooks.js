'use strict';
// Code the Jotform config cannot say on its own. Jotform's API writes its
// times without a zone ('2025-03-04 09:15:00'), in its server's time (US
// Eastern, Jotform's support says), and its filter takes times the same way.
// These template functions turn such a time into UTC and back, in the time
// zone the user picked (America/New_York unless they change it).

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

// Whether a name is an IANA time zone that this Node knows.
const validZone = (zone) => {
  if (typeof zone !== 'string' || !zone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone.trim() }); // eslint-disable-line no-new
    return true;
  } catch (e) {
    return false;
  }
};

// The wall clock in a zone at an instant, as [y, m, d, h, min, s].
const wallClock = (t, zone) => {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t))) parts[p.type] = p.value;
  return [Number(parts.year), Number(parts.month), Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second)];
};

// How far a zone is ahead of UTC at an instant, in milliseconds.
const offsetAt = (t, zone) => {
  const [y, mo, d, h, mi, s] = wallClock(t, zone);
  return Date.UTC(y, mo - 1, d, h, mi, s) - Math.floor(t / 1000) * 1000;
};

// '2025-03-04 09:15:00' in the zone -> '2025-03-04T14:15:00.000Z'. Empty
// becomes null; a time that already names its zone, or a number, is read
// as it is.
const jotformTime = (value, zone = 'America/New_York') => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return new Date(value < 1e11 ? value * 1000 : value).toISOString();
  const text = String(value).trim();
  if (!text || text === '0000-00-00 00:00:00') return null;
  const m = LOCAL.exec(text);
  if (!m) {
    const t = Date.parse(text);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
  // The offset at the wall time read as UTC, then at the instant that
  // gives, which settles it either side of a daylight saving change.
  let t = wall - offsetAt(wall, zone);
  t = wall - offsetAt(t, zone);
  return new Date(t).toISOString();
};

// An instant -> '2025-03-04 09:15:00' in the zone (whole seconds, rounded
// down), as Jotform's filter takes it.
const jotformLocal = (value, zone = 'America/New_York') => {
  if (value === null || value === undefined || value === '') return null;
  const t = typeof value === 'number' ? (value < 1e11 ? value * 1000 : value) : Date.parse(String(value));
  if (!Number.isFinite(t)) return null;
  const [y, mo, d, h, mi, s] = wallClock(t, zone);
  const p = (n) => String(n).padStart(2, '0');
  return `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}:${p(s)}`;
};

// The filter for a read of submissions: created (or, for edits, updated)
// after the instant, as Jotform's JSON filter text.
const submissionFilter = (kind, start, zone = 'America/New_York') => {
  const local = jotformLocal(start, zone);
  if (!local) return null;
  return JSON.stringify({ [kind === 'updated' ? 'updated_at:gt' : 'created_at:gt']: local });
};

module.exports = { validZone, jotformTime, jotformLocal, submissionFilter };
