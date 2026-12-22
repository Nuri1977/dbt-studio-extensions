'use strict';
// Code the Notion config cannot say on its own. Notion's search takes its
// paging cursor in the JSON body and refuses a start_cursor of null, so the
// body is built here; the other hooks turn Notion's rich text into plain text.

// The body of a search for one kind of object ('page' or 'data_source'),
// newest edit first, with the cursor of the next page when there is one.
const searchBody = (kind, cursor) => ({
  filter: { property: 'object', value: kind },
  sort: { direction: 'descending', timestamp: 'last_edited_time' },
  page_size: 100,
  ...(cursor ? { start_cursor: cursor } : {}),
});

// A rich text list as plain text.
const plainText = (richText) => (Array.isArray(richText) ? richText.map((t) => (t && typeof t.plain_text === 'string' ? t.plain_text : '')).join('') : null);

// The text of a page's title property, whatever the property is called.
const pageTitle = (properties) => {
  if (!properties || typeof properties !== 'object') return null;
  const title = Object.values(properties).find((p) => p && p.type === 'title');
  return title ? plainText(title.title) : null;
};

// The id of a page's or data source's parent, whatever kind it is.
const parentId = (parent) => {
  if (!parent || typeof parent !== 'object' || !parent.type) return null;
  const id = parent[parent.type];
  return typeof id === 'string' ? id : null;
};

module.exports = { searchBody, plainText, pageTitle, parentId };
