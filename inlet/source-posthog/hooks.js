'use strict';
// Code the PostHog config cannot say on its own.
//
// eventsQuery: builds the HogQL query that reads one window of events from
// POST /api/projects/:project_id/query/ (kind HogQLQuery). PostHog's docs ask
// for keyset paging on timestamp (OFFSET is refused for personal API keys),
// so the query reads timestamp >= the window's start (or, after the first
// page, >= the last row's timestamp, to the second) and < the window's end,
// oldest first, PAGE rows at a time; rows read twice where a page ends are
// kept once (the stream dedupes on uuid). Times go in as whole seconds since
// 1970 through toDateTime(n), which is the same instant whatever the
// project's time zone is. Event names typed in the settings are quoted as
// HogQL strings.
//
// hogqlRows: a HogQL answer is { columns: [...], results: [[...], ...] };
// each row becomes an object keyed by the column names, and properties
// (returned as JSON text) is parsed.

const PAGE = 10000;

const seconds = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Math.floor(value > 1e11 ? value / 1000 : value);
  if (/^\d+$/.test(String(value))) return Number(value);
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
};

// A HogQL string literal: backslashes and single quotes escaped.
const hogqlString = (text) => `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const eventNames = (text) =>
  String(text ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const eventsQuery = (start, end, token, names) => {
  const from = Math.max(seconds(start) ?? 0, seconds(token) ?? 0);
  const to = seconds(end);
  const where = [`timestamp >= toDateTime(${from})`];
  if (to !== null) where.push(`timestamp < toDateTime(${to})`);
  const list = eventNames(names);
  if (list.length) where.push(`event IN (${list.map(hogqlString).join(', ')})`);
  return [
    'SELECT uuid, event, timestamp, distinct_id, person_id,',
    'properties.$session_id AS session_id, properties.$current_url AS current_url, properties.$lib AS lib,',
    'elements_chain, properties',
    'FROM events',
    `WHERE ${where.join(' AND ')}`,
    `ORDER BY timestamp ASC, uuid ASC LIMIT ${PAGE}`,
  ].join(' ');
};

const parseJson = (value) => {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value);
  } catch (e) {
    return value;
  }
};

const hogqlRows = (body) => {
  const columns = (body && body.columns) || [];
  return ((body && body.results) || []).map((row) => {
    const out = {};
    columns.forEach((name, i) => { out[name] = Array.isArray(row) ? row[i] : row[name]; });
    if ('properties' in out) out.properties = parseJson(out.properties);
    return out;
  });
};

module.exports = { eventsQuery, hogqlRows, hogqlString, PAGE };
