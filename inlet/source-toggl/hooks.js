'use strict';
// Code the Toggl Track config cannot say on its own.
//
// readTimeEntries, a stream that reads itself. Toggl's own docs say that
// GET /api/v9/me/time_entries returns at most 1,000 entries, of the token's
// user only, and point to the Reports API's detailed report for the whole
// list. That report (POST /reports/api/v3/workspace/{id}/search/time_entries)
// covers one workspace at a time ("the Reports API does not support
// cross-workspace reports") and takes a start_date and end_date (days,
// inclusive, start before end). So this hook asks for each workspace in
// turn, in windows of at most a year from the start day to tomorrow, and
// reads each window's pages: the X-Next-Row-Number header of an answer,
// sent back as first_row_number, as Toggl's Reports overview says.
//
// Each row of the report is a group of entries with the same user,
// description, project, task, tags and billable flag; its entries are in
// time_entries. Every entry becomes a record with its group's fields.
//
// Written from Toggl's own API documentation (engineering.toggl.com).

const DAY = 86400000;
const WINDOW_DAYS = 365;

const day = (t) => new Date(t).toISOString().slice(0, 10);
const dayStart = (text) => Date.parse(`${String(text).slice(0, 10)}T00:00:00Z`);

// The windows [start_date, end_date] (inclusive days) from `from` to `to`.
// Toggl asks for start_date before end_date, so a window is never one day.
const windows = (from, to) => {
  const out = [];
  let a = from;
  while (a <= to) {
    let b = Math.min(a + (WINDOW_DAYS - 1) * DAY, to);
    if (b === a) a -= DAY;
    out.push({ start_date: day(a), end_date: day(b) });
    a = b + DAY;
  }
  return out;
};

// Where the report starts: the day before `start` (start_date is read in
// each entry's user's own time zone), else 365 days back.
const reportStart = (start, now) => {
  const text = start === null || start === undefined ? '' : String(start);
  const t = text ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : text) : NaN;
  return Number.isFinite(t) ? dayStart(new Date(t).toISOString()) - DAY : dayStart(new Date(now).toISOString()) - WINDOW_DAYS * DAY;
};

const listOf = (body) => (Array.isArray(body) ? body : body && Array.isArray(body.items) ? body.items : []);

async function* readTimeEntries({ config, vars, start, send, signal }) {
  const now = Date.now();
  const from = reportStart(start, now);
  // Tomorrow, so entries of users in time zones ahead of UTC are in.
  const to = dayStart(new Date(now).toISOString()) + DAY;
  const pageSize = Math.max(1, Math.min(1000, Number(config.report_page_size) || 50));
  const only = Array.isArray(vars.workspace_ids) ? vars.workspace_ids : [];
  const res = await send({ path: '/api/v9/me/workspaces' });
  const workspaces = listOf(res.body).filter((w) => !only.length || only.includes(String(w.id)));
  for (const workspace of workspaces) {
    for (const range of windows(from, to)) {
      let row = null;
      for (;;) {
        if (signal && signal.aborted) return;
        const answer = await send({ // eslint-disable-line no-await-in-loop
          method: 'POST',
          path: `/reports/api/v3/workspace/${workspace.id}/search/time_entries`,
          json: { ...range, page_size: pageSize, first_row_number: row, order_by: 'date', order_dir: 'ASC', grouped: false, enrich_response: false },
        });
        for (const group of listOf(answer.body)) {
          const { time_entries: entries, ...fields } = group;
          for (const entry of Array.isArray(entries) ? entries : []) yield { ...fields, ...entry, workspace_id: workspace.id };
        }
        const next = answer.headers && answer.headers.get ? answer.headers.get('x-next-row-number') : null;
        if (!next) break;
        if (Number(next) === row) throw new Error(`Toggl gave the same next row number twice for workspace ${workspace.id}; stopped to avoid reading the same page forever`);
        row = Number(next);
      }
    }
  }
}

module.exports = { readTimeEntries, windows, reportStart };
