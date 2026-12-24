'use strict';
// Code the PrestaShop config cannot say on its own.
//
// PrestaShop's webservice writes times as "YYYY-MM-DD HH:MM:SS" in the shop's
// own time zone, with no zone in the text, an empty date as
// "0000-00-00 00:00:00", yes/no fields as "1" and "0", and translated fields
// (a product's name, a category's description ...) as one value or, when more
// than one language is asked for, a list of { id, value }. Its JSON lists
// are wrapped in the resource's name ({ "orders": [...] }), and an empty list
// comes as [] (the whole answer) instead.
//
// psRecords is the records hook of every stream: it takes the list named
// after the stream, turns each record's zone-less times into ISO times in
// UTC (by the shop's time zone setting), empty dates into null and a
// translated field into the text of the chosen language. Template functions:
// psShopTime (an ISO time as the shop's local "YYYY-MM-DD HH:MM:SS", for the
// date filter), psBool ("1"/"0" as true/false) and psZoneOk (whether a time
// zone name is known).

const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;
const ZERO_DATE = /^0000-00-00( 00:00:00)?$/;

const formatters = new Map();
const formatter = (zone) => {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatters.get(zone);
};

const zoneOf = (zone) => {
  const z = String(zone ?? '').trim();
  return z || 'UTC';
};

// Whether a time zone name (Europe/Paris, UTC ...) is known.
const psZoneOk = (zone) => {
  try {
    formatter(zoneOf(zone));
    return true;
  } catch (e) {
    return false;
  }
};

// The wall clock of a moment in a zone, as numbers.
const wallClock = (ms, zone) => {
  const parts = Object.fromEntries(formatter(zone).formatToParts(new Date(ms)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  return parts;
};

// How far a zone's wall clock is ahead of UTC at a moment, in milliseconds.
const offsetAt = (ms, zone) => {
  const p = wallClock(ms, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
};

// A shop's local "YYYY-MM-DD HH:MM:SS" as an ISO time in UTC. Empty dates
// give null; text that is not such a time is given back as it is.
const fromShopTime = (value, zone) => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (text === '' || ZERO_DATE.test(text)) return null;
  const m = LOCAL_TIME.exec(text);
  if (!m) return value;
  const z = zoneOf(zone);
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  // Two rounds find the offset that applies at the moment itself (near a
  // daylight saving change the first guess can be an hour off).
  let t = guess - offsetAt(guess, z);
  t = guess - offsetAt(t, z);
  return new Date(t).toISOString();
};

const two = (n) => String(n).padStart(2, '0');

// An ISO time (or seconds) as the shop's local "YYYY-MM-DD
// HH:MM:SS", the form PrestaShop's date filters compare with.
const psShopTime = (value, zone) => {
  if (value === null || value === undefined || value === '') return null;
  // A day (the start date) is already the shop's own day.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return `${value.trim()} 00:00:00`;
  const ms = typeof value === 'number' ? (Math.abs(value) < 1e11 ? value * 1000 : value) : Date.parse(String(value));
  if (!Number.isFinite(ms)) return null;
  const p = wallClock(ms, zoneOf(zone));
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}:${two(p.second)}`;
};

// "1"/"0" (or 1/0, true/false) as true/false; anything else as null.
const psBool = (value) => {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
};

const isTranslations = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === 'object' && !Array.isArray(x) && 'id' in x && 'value' in x && Object.keys(x).length === 2);

// The text of a translated field in a language (by ID), else the first one.
const pickLanguage = (list, languageId) => {
  const want = languageId === null || languageId === undefined || languageId === '' ? null : String(languageId);
  const hit = want !== null ? list.find((x) => String(x.id) === want) : null;
  return (hit || list[0]).value;
};

// One record: its own fields (not its associations) made plain.
const normalize = (record, zone, languageId) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
  const out = {};
  for (const [k, v] of Object.entries(record)) {
    if (k === 'associations') out[k] = v;
    else if (typeof v === 'string') out[k] = ZERO_DATE.test(v.trim()) ? null : LOCAL_TIME.test(v.trim()) ? fromShopTime(v, zone) : v;
    else if (isTranslations(v)) out[k] = pickLanguage(v, languageId);
    else out[k] = v;
  }
  return out;
};

// The records hook: the list named after the stream (an empty list may come
// as [] or {}), each record made plain.
const psRecords = (body, scope) => {
  const name = scope && scope.stream && scope.stream.name;
  if (!body || typeof body !== 'object' || Array.isArray(body) || !name) return [];
  let list = body[name];
  if (list === null || list === undefined || list === '') return [];
  if (!Array.isArray(list)) list = typeof list === 'object' && Object.keys(list).length === 0 ? [] : [list];
  const config = (scope && scope.config) || {};
  const vars = (scope && scope.vars) || {};
  return list.map((r) => normalize(r, vars.tz ?? config.time_zone, vars.language ?? config.language_id));
};

module.exports = { psRecords, psShopTime, psBool, psZoneOk, fromShopTime };
