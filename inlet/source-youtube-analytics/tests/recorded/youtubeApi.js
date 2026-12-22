'use strict';
// Recorded YouTube APIs for the tests: one channel with 64 videos and its
// daily reports, in the shape of Google's references, served the way the
// APIs answer:
//   - oauth2.googleapis.com/token: an access token for a refresh token
//     (grant_type refresh_token), invalid_grant for a refused one;
//   - YouTube Data API v3 (youtube.googleapis.com/youtube/v3): channels
//     (mine=true), playlistItems of the uploads playlist (maxResults at most
//     50, pageToken / nextPageToken, newest first) and videos by id (at most
//     50), statistics as text;
//   - YouTube Analytics API v2 (youtubeanalytics.googleapis.com/v2/reports):
//     ids=channel==MINE, startDate/endDate, metrics, dimensions, sort,
//     maxResults/startIndex, answered as kind, columnHeaders and rows (no
//     rows when there is no data), data only through the last settled day,
//     the documented dimension rules (video and country reports without day,
//     the video report needing sort and maxResults of 200 or less), an
//     unsupported query as 400 "The query is not supported.", and one 403
//     rateLimitExceeded.
// Not captured from a real account; the data was written from the APIs'
// documented shape.

const CLIENT_ID = 'recorded-youtube-client.apps.googleusercontent.com';
const CLIENT_SECRET = 'recorded-youtube-client-secret';
const REFRESH_TOKEN = 'recorded-youtube-refresh-token';
const ACCESS_TOKEN = 'recorded-youtube-access-token';
const DAY = 86400000;
const CHANNEL = 'UCrosettastudio000000001';
const UPLOADS = 'UUrosettastudio000000001';

const COUNTRIES = ['US', 'MK', 'DE', 'GB', 'IN', 'BR', 'FR', 'CA', 'IT', 'ES', 'NL', 'ZZ'];
const TRAFFIC = ['YT_SEARCH', 'RELATED_VIDEO', 'YT_CHANNEL', 'EXT_URL', 'PLAYLIST', 'SUBSCRIBER', 'NOTIFICATION', 'SHORTS', 'NO_LINK_OTHER'];
const PLAYBACK = ['WATCH', 'EMBEDDED', 'BROWSE', 'CHANNEL', 'SEARCH'];
const DEVICES = [['DESKTOP', 'WINDOWS'], ['DESKTOP', 'MACINTOSH'], ['MOBILE', 'ANDROID'], ['MOBILE', 'IOS'], ['TV', 'SMART_TV'], ['TABLET', 'IOS']];
const DEMOGRAPHICS = ['age13-17', 'age18-24', 'age25-34', 'age35-44', 'age45-54', 'age55-64', 'age65-'].flatMap((a) => ['female', 'male'].map((g) => [a, g])).concat([['age18-24', 'user_specified'], ['age25-34', 'user_specified']]);

const METRIC_TYPES = { views: 'INTEGER', engagedViews: 'INTEGER', estimatedMinutesWatched: 'INTEGER', averageViewDuration: 'INTEGER', averageViewPercentage: 'FLOAT', subscribersGained: 'INTEGER', subscribersLost: 'INTEGER', likes: 'INTEGER', dislikes: 'INTEGER', comments: 'INTEGER', shares: 'INTEGER', videosAddedToPlaylists: 'INTEGER', videosRemovedFromPlaylists: 'INTEGER', viewerPercentage: 'FLOAT' };

const createYouTubeApi = () => {
  const TODAY = Math.floor(Date.now() / DAY) * DAY;
  const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
  const day = (n) => ymd(TODAY + n * DAY);
  let last = day(-2); // the last day with settled data
  let calls = 0;
  const bump = {}; // late data: extra views by day
  const vid = (v) => `rv${String(v).padStart(9, '0')}`;
  const video = (v, published) => ({
    kind: 'youtube#video',
    etag: `etag-${v}`,
    id: vid(v),
    snippet: { publishedAt: `${published}T15:00:00Z`, channelId: CHANNEL, title: `Rosetta Studio tutorial ${v}`, description: `Part ${v} of the series.`, thumbnails: { default: { url: `https://i.ytimg.com/vi/${vid(v)}/default.jpg`, width: 120, height: 90 } }, channelTitle: 'Rosetta Studio', tags: v % 3 ? ['dbt', 'sql'] : undefined, categoryId: '28', liveBroadcastContent: 'none', defaultAudioLanguage: 'en' },
    contentDetails: { duration: v % 10 === 0 ? 'PT1H2M3S' : `PT${5 + (v % 20)}M${v % 60}S`, dimension: '2d', definition: v % 4 ? 'hd' : 'sd', caption: v % 2 ? 'true' : 'false', licensedContent: false, contentRating: {}, projection: 'rectangular' },
    statistics: { viewCount: String(1000 + v * 37), likeCount: String(50 + v), favoriteCount: '0', commentCount: String(v % 9) },
    status: { uploadStatus: 'processed', privacyStatus: v === 7 ? 'unlisted' : 'public', license: 'youtube', embeddable: true, publicStatsViewable: true, madeForKids: false },
  });
  const videos = Array.from({ length: 64 }, (_, v) => video(v, day(-200 + v * 2)));

  // A number for a day and a key, the same on every call.
  const seed = (date, key) => {
    let h = 2166136261;
    for (const ch of `${date}|${key}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return h;
  };
  const metricsFor = (date, key, scale = 1) => {
    const s = seed(date, key);
    const views = Math.round(((s % 900) + 100) * scale) + (key === 'channel' ? bump[date] || 0 : 0);
    return {
      views,
      engagedViews: Math.round(views * 0.8),
      estimatedMinutesWatched: Math.round(views * 3.5),
      averageViewDuration: 120 + (s % 300),
      averageViewPercentage: Number((30 + (s % 4000) / 100).toFixed(2)),
      subscribersGained: s % 13,
      subscribersLost: s % 3,
      likes: Math.round(views / 20),
      dislikes: s % 4,
      comments: s % 11,
      shares: s % 7,
      videosAddedToPlaylists: s % 5,
      videosRemovedFromPlaylists: s % 2,
    };
  };

  const days = (from, to) => {
    const out = [];
    const end = to < last ? to : last;
    for (let t = Date.parse(`${from}T00:00:00Z`); ymd(t) <= end; t += DAY) out.push(ymd(t));
    return out;
  };

  const videoRows = (date) => {
    const i = Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY);
    // Of the first 64 videos, three in four have views on a day; a newer
    // video has views every day from its publishing day.
    return videos
      .filter((v) => v.snippet.publishedAt.slice(0, 10) <= date)
      .filter((v) => {
        const n = Number(v.id.slice(2));
        return n >= 64 || (n + i) % 4 !== 0;
      })
      .map((v) => ({ video: v.id, ...metricsFor(date, v.id, 0.2) }));
  };

  // Rows of a report: objects with dimension and metric values.
  const reportRows = (dims, start, end) => {
    const key = dims.join(',');
    const ds = days(start, end);
    if (key === 'day') return ds.map((d) => ({ day: d, ...metricsFor(d, 'channel') }));
    if (key === 'video') return start === end ? (start <= last ? videoRows(start) : []) : null;
    if (key === 'country') return start === end ? ds.flatMap((d) => COUNTRIES.map((c) => ({ country: c, ...metricsFor(d, c, 0.3) }))) : null;
    if (key === 'day,insightTrafficSourceType') return ds.flatMap((d) => TRAFFIC.map((t) => ({ day: d, insightTrafficSourceType: t, ...metricsFor(d, t, 0.25) })));
    if (key === 'day,insightPlaybackLocationType') return ds.flatMap((d) => PLAYBACK.map((p) => ({ day: d, insightPlaybackLocationType: p, ...metricsFor(d, p, 0.4) })));
    if (key === 'day,deviceType,operatingSystem') return ds.flatMap((d) => DEVICES.map(([dt, os]) => ({ day: d, deviceType: dt, operatingSystem: os, ...metricsFor(d, dt + os, 0.3) })));
    if (key === 'ageGroup,gender') return ds.flatMap(() => DEMOGRAPHICS.map(([a, g], k) => ({ ageGroup: a, gender: g, viewerPercentage: Number((100 / DEMOGRAPHICS.length + (k % 3) - 1).toFixed(1)) })));
    return null;
  };

  const googleError = (code, message, reason, status) => ({ status: code, json: { error: { code, message, errors: [{ message, domain: 'global', reason }], status } } });

  const tokenHandler = (req) => {
    if (req.method !== 'POST' || req.path !== '/token') return { status: 404, text: 'Not Found' };
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Invalid grant_type: ' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'The OAuth client was not found.' } };
    if (b.refresh_token !== REFRESH_TOKEN) return { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };
    return { json: { access_token: ACCESS_TOKEN, expires_in: 3599, scope: 'https://www.googleapis.com/auth/yt-analytics.readonly https://www.googleapis.com/auth/youtube.readonly', token_type: 'Bearer' } };
  };

  const signedIn = (req) => req.headers.authorization === `Bearer ${ACCESS_TOKEN}`;
  const unauthorized = () => googleError(401, 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.', 'authError', 'UNAUTHENTICATED');

  const dataHandler = (req) => {
    if (!signedIn(req)) return unauthorized();
    const q = req.query;
    if (req.path === '/youtube/v3/channels') {
      if (q.get('mine') !== 'true' || !q.get('part')) return googleError(400, 'No filter selected. Expected one of: mine, id, forHandle, forUsername.', 'missingRequiredParameter', 'INVALID_ARGUMENT');
      return { json: { kind: 'youtube#channelListResponse', etag: 'etag-channels', pageInfo: { totalResults: 1, resultsPerPage: 5 }, items: [{ kind: 'youtube#channel', etag: 'etag-channel', id: CHANNEL, snippet: { title: 'Rosetta Studio', description: 'Tutorials for Rosetta Studio.', customUrl: '@rosettastudio', publishedAt: '2023-04-01T09:30:00.123456Z', thumbnails: { default: { url: 'https://yt3.ggpht.com/rosetta=s88', width: 88, height: 88 } }, country: 'MK' }, contentDetails: { relatedPlaylists: { likes: '', uploads: UPLOADS } }, statistics: { viewCount: '154321', subscriberCount: '2310', hiddenSubscriberCount: false, videoCount: String(videos.length) } }] } };
    }
    if (req.path === '/youtube/v3/playlistItems') {
      if (q.get('playlistId') !== UPLOADS) return googleError(404, 'The playlist identified with the request\'s <code>playlistId</code> parameter cannot be found.', 'playlistNotFound', 'NOT_FOUND');
      const size = Number(q.get('maxResults') || 5);
      if (size > 50) return googleError(400, 'Invalid value for maxResults.', 'invalidValue', 'INVALID_ARGUMENT');
      const from = q.get('pageToken') ? Number(Buffer.from(q.get('pageToken'), 'base64').toString().slice(2)) : 0;
      const newest = videos.slice().sort((a, b) => b.snippet.publishedAt.localeCompare(a.snippet.publishedAt));
      const page = newest.slice(from, from + size);
      return { json: { kind: 'youtube#playlistItemListResponse', etag: 'etag-items', nextPageToken: from + size < newest.length ? Buffer.from(`p:${from + size}`).toString('base64') : undefined, pageInfo: { totalResults: newest.length, resultsPerPage: size }, items: page.map((v) => ({ kind: 'youtube#playlistItem', etag: `etag-item-${v.id}`, id: `item-${v.id}`, contentDetails: { videoId: v.id, videoPublishedAt: v.snippet.publishedAt } })) } };
    }
    if (req.path === '/youtube/v3/videos') {
      const ids = (q.get('id') || '').split(',').filter(Boolean);
      if (ids.length > 50) return googleError(400, 'The request specifies too many video IDs.', 'invalidValue', 'INVALID_ARGUMENT');
      return { json: { kind: 'youtube#videoListResponse', etag: 'etag-videos', pageInfo: { totalResults: ids.length, resultsPerPage: ids.length }, items: ids.map((id) => videos.find((v) => v.id === id)).filter(Boolean) } };
    }
    return googleError(404, 'Not Found', 'notFound', 'NOT_FOUND');
  };

  const analyticsHandler = (req) => {
    if (req.path !== '/v2/reports') return googleError(404, 'Not Found', 'notFound', 'NOT_FOUND');
    if (!signedIn(req)) return unauthorized();
    calls += 1;
    if (calls === 7) return googleError(403, 'The request cannot be completed because you have exceeded your quota.', 'rateLimitExceeded', 'PERMISSION_DENIED');
    const q = req.query;
    const invalid = (message) => googleError(400, message, 'badRequest', 'INVALID_ARGUMENT');
    if (q.get('ids') !== 'channel==MINE') return invalid('Invalid value for ids.');
    const start = q.get('startDate');
    const end = q.get('endDate');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end || '')) return invalid('Required startDate and endDate (YYYY-MM-DD).');
    if (start > end) return invalid('The start date must be on or before the end date.');
    const metrics = (q.get('metrics') || '').split(',').filter(Boolean);
    if (!metrics.length || metrics.some((m) => !METRIC_TYPES[m])) return invalid('Unknown identifier in metrics.');
    const dims = (q.get('dimensions') || '').split(',').filter(Boolean);
    const max = Number(q.get('maxResults') || 0);
    const startIndex = Number(q.get('startIndex') || 1);
    if (startIndex < 1) return invalid('startIndex must be at least 1.');
    if (dims.join(',') === 'video' && (!q.get('sort') || !max || max > 200)) return invalid('The query is not supported.');
    if (metrics.includes('viewerPercentage') && metrics.length > 1) return invalid('The query is not supported.');
    const rows = reportRows(dims, start, end);
    if (!rows) return invalid('The query is not supported.');
    const sort = q.get('sort');
    if (sort === '-views') rows.sort((a, b) => b.views - a.views);
    const page = max ? rows.slice(startIndex - 1, startIndex - 1 + max) : rows.slice(startIndex - 1);
    const columns = dims.concat(metrics);
    const body = {
      kind: 'youtubeAnalytics#resultTable',
      columnHeaders: columns.map((name) => ({ name, columnType: dims.includes(name) ? 'DIMENSION' : 'METRIC', dataType: dims.includes(name) ? 'STRING' : METRIC_TYPES[name] })),
    };
    if (page.length) body.rows = page.map((r) => columns.map((c) => r[c]));
    return { json: body };
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH_TOKEN,
    day,
    metricsFor,
    videoRows,
    tokenHandler,
    dataHandler,
    analyticsHandler,
    // One more settled day, late views on a day already read, and a new
    // video published yesterday.
    advance: () => {
      last = day(-1);
      bump[day(-3)] = 250;
      videos.push(video(64, day(-1)));
    },
  };
};

module.exports = { createYouTubeApi };
