'use strict';
// Code the Eventbrite config cannot say on its own. Eventbrite's
// changed_since filter takes a UTC time in whole seconds with a Z
// (2025-01-01T00:00:00Z), as its API reference shows; a time with
// milliseconds is not one of the forms it documents.

const eventbriteTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value);
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  return Number.isFinite(t) ? `${new Date(Math.floor(t / 1000) * 1000).toISOString().slice(0, 19)}Z` : null;
};

module.exports = { eventbriteTime };
