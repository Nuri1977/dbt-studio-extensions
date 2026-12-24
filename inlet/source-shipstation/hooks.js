'use strict';
// Code the ShipStation config cannot say on its own: ShipStation's API v1
// sends and takes times in US Pacific time with no zone ("2026-12-01T08:15:00.0000000").
//
// pacific(text): such a time as ISO time in UTC (text that has a zone is kept).
// toPacific(time): a time as Pacific text, for the modifyDateStart and
// createDateStart filters ("2026-12-01 08:15:00").

const ZONE = 'America/Los_Angeles';
const parts = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const wall = (t) => {
  const p = Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { p, ms: Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) };
};

const pacific = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  if (/(z|[+-]\d\d:?\d\d)$/i.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? new Date(t).toISOString() : s;
  }
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?)?$/.exec(s);
  if (!m) return s;
  const local = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0), m[7] ? Math.round(Number(m[7]) * 1000) : 0);
  // The zone's offset at that moment (twice, for the hours around a change).
  let t = local - (wall(local).ms - local);
  t = local - (wall(t).ms - t);
  return new Date(t).toISOString();
};

const toPacific = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const t = typeof v === 'number' ? v : Date.parse(String(v));
  if (!Number.isFinite(t)) return null;
  const { p } = wall(t);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};

module.exports = { pacific, toPacific };
