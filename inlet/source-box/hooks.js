'use strict';
// Code the Box config cannot say on its own.
//
// walkFolder, a stream that reads itself: Box lists one folder at a time
// (GET /folders/{id}/items), so the folder_items stream walks the tree under
// the chosen folder, folder by folder, reading each folder's pages with
// marker paging, and gives every file, folder and web link with the folder
// it is in and its path.
//
// boxTime writes a time the way Box's created_after and created_before
// take it (RFC 3339 without fractions), or null when there is none.
//
// Written from Box's own API reference (the OpenAPI description Box
// publishes in github.com/box/box-openapi).

// The fields asked for in a folder listing. With `fields`, Box answers
// only these (and the item's type and id).
const ITEM_FIELDS = [
  'id', 'type', 'name', 'parent', 'size', 'sha1', 'etag', 'sequence_id', 'description', 'extension', 'item_status',
  'created_at', 'modified_at', 'content_created_at', 'content_modified_at', 'created_by', 'modified_by', 'owned_by',
  'shared_link', 'has_collaborations', 'is_externally_owned', 'url', 'file_version', 'tags', 'lock',
].join(',');

const boxTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value);
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  return Number.isFinite(t) ? new Date(Math.floor(t / 1000) * 1000).toISOString().replace('.000Z', 'Z') : null;
};

// read hook: every item under the folder in the settings ("0" is All Files).
async function* walkFolder({ config, send, signal }) {
  const root = String(config.folder_id ?? '').trim() || '0';
  const queue = [{ id: root, path: '' }];
  const seen = new Set([root]);
  while (queue.length) {
    const folder = queue.shift();
    let marker = null;
    for (;;) {
      if (signal && signal.aborted) return;
      const res = await send( // eslint-disable-line no-await-in-loop
        {
          path: '/folders/{{ folder.id }}/items',
          headers: { 'as-user': '{{ (config.as_user_id | trim) or null }}' },
          query: { fields: ITEM_FIELDS, usemarker: 'true', limit: 1000, marker: '{{ folder.marker }}' },
        },
        { folder: { id: folder.id, marker } },
      );
      const body = res.body || {};
      for (const entry of Array.isArray(body.entries) ? body.entries : []) {
        const item = { ...entry, folder_id: folder.id, path: `${folder.path}/${entry.name}` };
        if (entry.type === 'folder' && !seen.has(entry.id)) {
          seen.add(entry.id);
          queue.push({ id: entry.id, path: item.path });
        }
        yield item;
      }
      const next = body.next_marker || null;
      if (!next) break;
      if (next === marker) throw new Error(`Box gave the same next marker twice for folder ${folder.id}; stopped to avoid reading the same page forever`);
      marker = next;
    }
  }
}

module.exports = { walkFolder, boxTime, ITEM_FIELDS };
