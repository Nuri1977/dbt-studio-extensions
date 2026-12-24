'use strict';
// Recorded Storyblok Management API (v1) for the tests, written by hand in the
// shape of Storyblok's Management API reference (storyblok.com/docs/api/
// management); NOT captured from a real space. Every name in it is made up.
//
// https://mapi.storyblok.com/v1/spaces/<id>/... (EU; other regions have their
// own hosts) with "Authorization: <personal access token>". Lists take page
// and per_page (at most 100), answer { <things>: [...] } and send the count in
// a Total header. Errors are { error } or a plain message; one 429 on the way.

const ORIGIN = 'https://api-us.storyblok.com';
const TOKEN = 'storyblok-recorded-pat-000000000000';
const SPACE = '287001';
const DAY = 86400000;
const iso = (t) => (t === null ? null : new Date(t).toISOString());

const createStoryblokApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / DAY) * DAY;
  const story = (k, t) => ({ id: 400000 + k, uuid: `uuid-${k}`, name: `Page ${k}`, slug: `page-${k}`, full_slug: `blog/page-${k}`, content_type: k % 10 ? 'article' : 'page', is_folder: false, is_startpage: false, published: k % 7 !== 0, unpublished_changes: false, parent_id: 399999, position: k, tag_list: k % 2 ? ['news'] : [], lang: 'default', last_author: { id: 77, userid: 'editor' }, created_at: iso(NOW - 300 * DAY), updated_at: iso(t), published_at: iso(t), first_published_at: iso(NOW - 300 * DAY) });
  // 450 stories, three changed a day over the last 150 days.
  const stories = Array.from({ length: 450 }, (_, k) => story(k, NOW - (149 - Math.floor(k / 3)) * DAY + (k % 3) * 3600000));
  const data = {
    stories,
    components: Array.from({ length: 12 }, (_, k) => ({ id: 9000 + k, name: `block_${k}`, display_name: `Block ${k}`, is_root: k < 2, is_nestable: k >= 2, component_group_uuid: null, schema: { title: { type: 'text' } }, created_at: iso(NOW - 400 * DAY), updated_at: iso(NOW - 10 * DAY) })),
    assets: Array.from({ length: 130 }, (_, k) => ({ id: 7000 + k, filename: `https://a.storyblok.com/f/${SPACE}/800x600/${k}/photo.jpg`, content_type: 'image/jpeg', content_length: 23456, asset_folder_id: null, alt: '', title: '', is_private: false, created_at: iso(NOW - 100 * DAY), updated_at: iso(NOW - 100 * DAY), deleted_at: null })),
    datasources: [{ id: 501, name: 'Colors', slug: 'colors', dimensions: [], created_at: iso(NOW - 200 * DAY), updated_at: iso(NOW - 20 * DAY) }],
    tags: [{ name: 'news', taggings_count: 225 }, { name: 'events', taggings_count: 0 }],
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== TOKEN) return { status: 401, json: { error: 'Unauthorized' } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too Many Requests' } };
    const prefix = `/v1/spaces/${SPACE}`;
    if (!req.path.startsWith(prefix)) return { status: 404, json: { error: 'Not found' } };
    const what = req.path.slice(prefix.length).replace(/^\//, '');
    if (what === '') return { json: { space: { id: Number(SPACE), name: 'Acme Website', plan: 'starter' } } };
    const rows = data[what];
    if (!rows) return { status: 404, json: { error: 'Not found' } };
    const per = Number(req.query.get('per_page') || 25);
    if (per > 100) return { status: 422, json: { error: 'per_page must be at most 100' } };
    const page = Number(req.query.get('page') || 1);
    return { headers: { total: String(rows.length), 'per-page': String(per) }, json: { [what]: rows.slice((page - 1) * per, page * per) } };
  };

  return {
    token: TOKEN,
    space: SPACE,
    handler,
    // A story edited today.
    advance: () => { stories[10].updated_at = iso(NOW + 4 * 3600000); },
  };
};

module.exports = { createStoryblokApi, ORIGIN };
