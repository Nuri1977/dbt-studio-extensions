'use strict';
// Code the Intercom config cannot say on its own. Intercom's search takes its
// query and its paging cursor in the JSON body, so the body is built here,
// leaving the cursor out on the first page.

// A search for records changed at or after a time (seconds since 1970),
// oldest change first, 150 to a page.
const searchBody = (since, cursor) => ({
  query: { field: 'updated_at', operator: '>', value: Math.max(0, Number(since || 0) - 1) },
  sort: { field: 'updated_at', order: 'ascending' },
  pagination: { per_page: 150, ...(cursor ? { starting_after: cursor } : {}) },
});

module.exports = { searchBody };
