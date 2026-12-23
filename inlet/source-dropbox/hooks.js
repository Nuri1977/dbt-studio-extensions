'use strict';
// Code the Dropbox config cannot say on its own.
//
// Every Dropbox API v2 call is a POST with a JSON body, and a list is read
// on by calling the route's "continue" endpoint with only the cursor the
// last answer gave ({ "cursor": "..." }). The body of the first call has the
// route's own arguments instead, so these hooks build the body for a page:
// the arguments when there is no cursor yet, else the cursor alone.
//
// eventKey: the team activity log's events have no ID of their own, so each
// event's key is a hash of the event as Dropbox answered it.
//
// Written from Dropbox's own API reference (the route and type definitions
// in github.com/dropbox/dropbox-api-spec).

const crypto = require('node:crypto');

// A folder path as Dropbox takes it: "" for the root (or the app folder),
// else "/like/this" without a slash at the end. IDs ("id:...") and
// namespace paths ("ns:...") are kept as they are.
const folderPath = (value) => {
  let p = value === null || value === undefined ? '' : String(value).trim();
  if (/^(id|ns|rev):/.test(p)) return p;
  p = p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '');
  if (p && !p.startsWith('/')) p = `/${p}`;
  return p;
};

// files/list_folder (recursive, the whole tree under the path), or
// files/list_folder/continue.
const listFolderBody = (path, cursor) =>
  cursor
    ? { cursor }
    : {
        path: folderPath(path),
        recursive: true,
        include_deleted: false,
        include_has_explicit_shared_members: true,
        include_mounted_folders: true,
        include_non_downloadable_files: true,
        limit: 2000,
      };

// A list that takes only a cursor on its next pages and nothing (every
// shared link of the user) on the first: sharing/list_shared_links.
const cursorBody = (cursor) => (cursor ? { cursor } : {});

// A list that takes a limit on the first page and a cursor on the next:
// sharing/list_folders, file_requests/list_v2, team/groups/list.
const limitBody = (limit, cursor) => (cursor ? { cursor } : { limit: Number(limit) });

// team/members/list, removed members too (their status says so).
const membersBody = (cursor) => (cursor ? { cursor } : { limit: 1000, include_removed: true });

// A time as Dropbox writes it ("2025-01-01T00:00:00Z", no fractions), or null.
const dropboxTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value);
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  return Number.isFinite(t) ? new Date(Math.floor(t / 1000) * 1000).toISOString().replace('.000Z', 'Z') : null;
};

// team_log/get_events from `start` (inclusive) to the time the sync started
// (exclusive), so its pages end; or team_log/get_events/continue.
const eventsBody = (start, end, cursor) => {
  if (cursor) return { cursor };
  const time = {};
  const from = dropboxTime(start);
  const to = dropboxTime(end);
  if (from) time.start_time = from;
  if (to) time.end_time = to;
  return { limit: 1000, ...(Object.keys(time).length ? { time } : {}) };
};

// A JSON value with its object keys sorted, so the same event always
// hashes the same.
const stable = (v) => {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
};

// The key of a team event: a hash of the whole event.
const eventKey = (record) => crypto.createHash('sha256').update(stable(record)).digest('hex').slice(0, 40);

module.exports = { folderPath, listFolderBody, cursorBody, limitBody, membersBody, dropboxTime, eventsBody, eventKey };
