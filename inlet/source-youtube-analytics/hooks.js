'use strict';
// Code the YouTube Analytics config cannot say on its own.
//
// reportRows: the Analytics API answers a report as a table, columnHeaders
// (names in the order asked: dimensions, then metrics) and rows (lists of
// values in that order), so this turns each row into an object keyed by the
// column names. A report with no data has no rows.
//
// readVideos: the channel's videos are the items of its uploads playlist
// (Data API playlistItems, 50 a page), and their details come from Data API
// videos, up to 50 IDs at a time; a config stream cannot chain those two
// requests. It reads one channel (slice.parent, a row of the channels
// stream). A channel without uploads answers playlistNotFound (404), which
// is no videos, not an error.
//
// durationSeconds: a video's ISO 8601 duration (PT1H2M3S, P1DT2H) as seconds.

const DATA_API = 'https://youtube.googleapis.com/youtube/v3';

const reportRows = (body) => {
  const headers = (body && Array.isArray(body.columnHeaders) ? body.columnHeaders : []).map((h) => h.name);
  const rows = body && Array.isArray(body.rows) ? body.rows : [];
  return rows.map((row) => Object.fromEntries(headers.map((name, i) => [name, row[i] === undefined ? null : row[i]])));
};

async function* readVideos({ slice, send }) {
  const playlist = slice && slice.parent ? slice.parent.uploads_playlist_id : null;
  if (!playlist) return;
  let pageToken = null;
  do {
    let page;
    try {
      page = await send({ url: `${DATA_API}/playlistItems`, query: { part: 'contentDetails', playlistId: playlist, maxResults: 50, pageToken } }); // eslint-disable-line no-await-in-loop
    } catch (error) {
      if (error.status === 404) return;
      throw error;
    }
    const ids = (page.body.items || []).map((item) => item.contentDetails && item.contentDetails.videoId).filter(Boolean);
    if (ids.length) {
      const videos = await send({ url: `${DATA_API}/videos`, query: { part: 'snippet,contentDetails,statistics,status', id: ids.join(','), maxResults: 50 } }); // eslint-disable-line no-await-in-loop
      for (const video of videos.body.items || []) yield video;
    }
    const next = page.body.nextPageToken || null;
    if (next && next === pageToken) throw new Error('YouTube gave the same playlist page token twice; stopped to avoid reading the same page forever');
    pageToken = next;
  } while (pageToken);
}

const durationSeconds = (value) => {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(value || ''));
  if (!m || value === 'P' || value === 'PT') return null;
  const [w, d, h, min, s] = m.slice(1).map((x) => Number(x || 0));
  return w * 604800 + d * 86400 + h * 3600 + min * 60 + s;
};

module.exports = { reportRows, readVideos, durationSeconds };
