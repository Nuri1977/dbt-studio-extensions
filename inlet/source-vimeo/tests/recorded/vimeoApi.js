'use strict';
// Recorded Vimeo API 3.4 (api.vimeo.com) for the tests, written by hand from
// Vimeo's API reference (developer.vimeo.com/api/reference), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// Bearer token; a wrong one is a 401 { error, developer_message }. Lists
// answer { total, page, per_page, paging: { next, previous, first, last },
// data } and take page and per_page (at most 100); paging.next is a path
// (/me/videos?page=2), or null on the last page. One 429.

const ORIGIN = 'https://api.vimeo.com';
const TOKEN = 'recordedvimeotoken00000000000001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');

const createVimeoApi = () => {
  let data;
  let calls = 0;
  const video = (k, at = T0 - (300 - k) * DAY) => ({ uri: `/videos/${880000 + k}`, name: `Clip ${k}`, description: k % 3 ? null : 'Behind the scenes', type: 'video', link: `https://vimeo.com/${880000 + k}`, duration: 30 + k, width: 1920, height: 1080, language: k % 2 ? 'en' : null, created_time: iso(at), modified_time: iso(at + DAY), release_time: iso(at), status: 'available', privacy: { view: k % 5 ? 'anybody' : 'unlisted', embed: 'public' }, stats: { plays: k * 7 }, tags: k % 4 ? [] : [{ uri: '/tags/bts', name: 'bts', tag: 'bts' }, { uri: '/tags/promo', name: 'promo', tag: 'promo' }], parent_folder: k % 2 ? { uri: `/users/42/projects/${600 + (k % 4)}`, name: 'Folder' } : null });
  const build = () => {
    data = {
      videos: Array.from({ length: 230 }, (_, k) => video(k)),
      folders: Array.from({ length: 4 }, (_, k) => ({ uri: `/users/42/projects/${600 + k}`, name: `Folder ${k}`, created_time: iso(T0 - 400 * DAY), modified_time: iso(T0 - k * DAY), privacy: { view: 'nobody' }, metadata: { connections: { videos: { uri: `/users/42/projects/${600 + k}/videos`, total: 28 + (k < 3 ? 1 : 0) } } } })),
      showcases: Array.from({ length: 2 }, (_, k) => ({ uri: `/users/42/albums/${7700 + k}`, name: `Showreel ${k}`, description: 'Best of', link: `https://vimeo.com/showcase/${7700 + k}`, created_time: iso(T0 - 100 * DAY), modified_time: iso(T0 - DAY), privacy: { view: 'anybody' }, metadata: { connections: { videos: { uri: '', total: 12 } } } })),
    };
  };
  build();

  const paths = { '/me/videos': 'videos', '/me/folders': 'folders', '/me/albums': 'showcases' };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: 'Something strange occurred. Please try again.', developer_message: 'The authentication token is missing a user ID and must be provided when uploading a video.', error_code: 8003 } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many API requests.' } };
    if (req.path === '/me') return { json: { uri: '/users/42', name: 'Acme Films', account: 'pro' } };
    const p = paths[req.path];
    if (!p) return { status: 404, json: { error: 'The requested page could not be found.' } };
    const per = Number(req.query.get('per_page') ?? 25);
    if (!(per >= 1 && per <= 100)) return { status: 400, json: { error: 'per_page must be between 1 and 100' } };
    let rows = data[p];
    if (req.query.get('sort') === 'date') rows = rows.slice().sort((a, b) => (req.query.get('direction') === 'asc' ? 1 : -1) * a.created_time.localeCompare(b.created_time));
    const n = Number(req.query.get('page') ?? 1);
    const last = Math.max(1, Math.ceil(rows.length / per));
    const link = (k) => `${req.path}?page=${k}&per_page=${per}&sort=date&direction=asc`;
    return { json: { total: rows.length, page: n, per_page: per, paging: { next: n < last ? link(n + 1) : null, previous: n > 1 ? link(n - 1) : null, first: link(1), last: link(last) }, data: rows.slice((n - 1) * per, n * per) } };
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    // Two new videos and a new showcase.
    advance: () => {
      data.videos.push(video(230, Date.now() - 60000), video(231, Date.now()));
      data.showcases.push({ ...data.showcases[0], uri: '/users/42/albums/7702', name: 'Holiday reel' });
    },
  };
};

module.exports = { createVimeoApi, ORIGIN };
