'use strict';
// Code the BambooHR config cannot say on its own.
//
// tableRows: BambooHR's changed table data (GET
// /employees/changed/tables/{table}?since=...) answers an object keyed by
// employee ID, { table, employees: { "123": { lastChanged, rows: [...] } } },
// and the employee ID is only the key, so the config cannot reach it. This
// turns that answer into one row per table row, with employeeId and the
// employee's lastChanged on each. The same streams read
// /employees/all/tables/{table} (a plain list of rows that carry employeeId)
// when there is no saved cursor and no start date; those rows get the time
// of the sync as lastChanged, so the next sync asks only for changes since.
//
// text: an ID as text (BambooHR sends some IDs as numbers and some as
// text), and null as null; the core's string filter would make null "".
//
// day: BambooHR can write an empty date as 0000-00-00; that, or empty
// text, becomes null so it is not written as a date.

const tableRows = (body, scope) => {
  if (body === null || body === undefined || body === '') return [];
  if (Array.isArray(body)) {
    const now = (scope && scope.now) || new Date().toISOString();
    return body.map((row) => ({ ...row, lastChanged: row.lastChanged || now }));
  }
  const employees = body.employees && typeof body.employees === 'object' ? body.employees : {};
  const out = [];
  for (const [id, entry] of Object.entries(employees)) {
    for (const row of (entry && entry.rows) || []) out.push({ ...row, employeeId: row.employeeId ?? id, lastChanged: entry.lastChanged ?? null });
  }
  return out;
};

const day = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || /^0000-00-00/.test(text)) return null;
  return text;
};

const text = (value) => (value === null || value === undefined || value === '' ? null : String(value));

module.exports = { tableRows, day, text };
