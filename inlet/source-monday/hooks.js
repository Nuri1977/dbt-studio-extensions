'use strict';
// Code the monday.com config cannot say on its own. monday.com answers many
// errors with HTTP 200 and an `errors` list beside (or instead of) `data`, so
// the streams read their records through mondayData, which turns such an
// answer into an error instead of an empty or partial page. mondayItems finds
// the items in either of the two answers of items paging: the board's first
// page (boards → items_page) or a later page (next_items_page). parseJson keeps a column's settings text as JSON.

const mondayData = (response) => {
  const errors = response && Array.isArray(response.errors) ? response.errors : [];
  if (errors.length) {
    const text = errors.map((e) => `${e.message || 'error'}${e.extensions && e.extensions.code ? ` (${e.extensions.code})` : ''}`).join('; ');
    const error = new Error(`monday.com answered: ${text}`);
    if (errors.some((e) => e.extensions && ['USER_ACCESS_DENIED', 'UserUnauthorizedException', 'missingRequiredPermissions'].includes(e.extensions.code))) error.failureType = 'config_error';
    throw error;
  }
  return (response && response.data) || {};
};

const mondayItems = (response) => {
  const data = mondayData(response);
  if (data.next_items_page) return data.next_items_page.items || [];
  const board = Array.isArray(data.boards) ? data.boards[0] : null;
  return (board && board.items_page && board.items_page.items) || [];
};

// A column's settings come as JSON text (settings_str); kept as JSON.
const parseJson = (text) => {
  if (typeof text !== 'string' || !text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return text;
  }
};

module.exports = { mondayData, mondayItems, parseJson };
