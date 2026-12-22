'use strict';
// Recorded Amplitude APIs for the tests: a project with 60 hours of events,
// event types, annotations, cohorts and daily figures, in the shape of
// Amplitude's API reference, served the way it answers: HTTP Basic with the
// project's API key and secret key (401 without it, 403 for wrong keys); the
// Export API (start and end as YYYYMMDDTHH, both inclusive, UTC, events
// picked by server_upload_time) answering a zip archive of gzipped files of
// one JSON event a line, a file or two per hour, or 404 for hours without
// data, and one 429; the Dashboard REST API's events/list, users (m=active or
// new, i=1) and sessions/average as { data: { series, xValues } }; the Chart
// Annotations API (v3) and the Behavioral Cohorts API. Times are relative to
// today. Not captured from a real project.

const zlib = require('node:zlib');

const API_KEY = 'recorded-amplitude-api-key';
const SECRET_KEY = 'recorded-amplitude-secret';
const APP = 424242;
const DAY = 86400000;
const HOUR = 3600000;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
// Amplitude's export times: UTC, a space, microseconds.
const amp = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')}.${String(ms % 1000).padStart(3, '0')}000`;
const hourOf = (text) => Date.UTC(Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8)), Number(text.slice(9, 11)));
const TYPES = ['Page Viewed', 'Song Played', 'Playlist Created', 'Subscription Started', 'Search Performed', 'Share Clicked'];

// A zip archive of { name, data, method (0 stored, 8 deflated), descriptor }.
const zip = (entries) => {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const body = e.method === 8 ? zlib.deflateRawSync(e.data) : e.data;
    const crc = zlib.crc32(e.data);
    const flags = e.descriptor ? 0x0008 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(e.method, 8);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(e.descriptor ? 0 : crc, 14);
    local.writeUInt32LE(e.descriptor ? 0 : body.length, 18);
    local.writeUInt32LE(e.descriptor ? 0 : e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const descriptor = Buffer.alloc(e.descriptor ? 16 : 0);
    if (e.descriptor) {
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(body.length, 8);
      descriptor.writeUInt32LE(e.data.length, 12);
    }
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(flags, 8);
    c.writeUInt16LE(e.method, 10);
    c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    parts.push(local, name, body, descriptor);
    offset += local.length + name.length + body.length + descriptor.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
};

const createAmplitudeApi = () => {
  const TODAY = Math.floor(Date.now() / DAY) * DAY;
  const START = TODAY - 4 * DAY;
  let events;
  let eventTypes;
  let exports = 0;
  let activeToday = 140;

  const event = (k, upload, happened) => ({
    server_received_time: amp(upload - 150),
    app: APP,
    device_carrier: k % 4 ? 'A1' : null,
    city: ['Skopje', 'Berlin', 'Lisbon', 'Austin'][k % 4],
    user_id: k % 5 ? `listener-${k % 300}` : null,
    uuid: `${String(k).padStart(8, '0')}-a1b2-4c3d-8e9f-${String(upload % 1e12).padStart(12, '0')}`,
    event_time: amp(happened),
    platform: k % 2 ? 'Web' : 'iOS',
    os_version: k % 2 ? '131' : '18.2',
    amplitude_id: 900000000 + (k % 300),
    user_creation_time: amp(START - 30 * DAY - (k % 300) * HOUR).slice(0, 19),
    processed_time: amp(upload + 2000),
    version_name: '4.2.0',
    ip_address: null,
    paying: k % 7 === 0 ? true : null,
    dma: null,
    group_properties: {},
    user_properties: { plan: ['free', 'premium', 'family'][k % 3], $referrer: k % 2 ? 'newsletter' : null },
    client_upload_time: amp(upload - 900),
    $insert_id: `ins-${k}-${upload}`,
    event_type: TYPES[k % TYPES.length],
    library: k % 2 ? 'amplitude-ts/2.11.0' : 'amplitude-swift/1.9.0',
    amplitude_attribution_ids: null,
    device_type: k % 2 ? 'Mac' : 'Apple iPhone 15',
    start_version: '4.0.0',
    location_lng: 21.43 + (k % 10) / 100,
    server_upload_time: amp(upload),
    event_id: k,
    location_lat: 41.99 + (k % 10) / 100,
    os_name: k % 2 ? 'Chrome' : 'ios',
    groups: {},
    event_properties: { source: ['home', 'search', 'library'][k % 3], ...(k % 6 === 1 ? { duration_ms: 180000 + k } : {}) },
    data: { path: '/2/httpapi' },
    device_id: `device-${k % 350}`,
    language: 'English',
    country: ['North Macedonia', 'Germany', 'Portugal', 'United States'][k % 4],
    region: null,
    session_id: happened - (happened % 1800000),
    device_family: k % 2 ? 'Mac' : 'Apple iPhone',
    sample_rate: null,
    client_event_time: amp(happened - 300),
  });

  const build = () => {
    // 60 hours from START, 8 to 26 events an hour; every ninth event happened
    // three days before it was uploaded.
    events = [];
    let k = 0;
    for (let h = 0; h < 60; h += 1) {
      const n = 8 + (h % 7) * 3;
      for (let j = 0; j < n; j += 1) {
        const upload = START + h * HOUR + Math.floor(((j + 1) * HOUR) / (n + 1));
        events.push(event(k, upload, upload - (k % 9 === 0 ? 3 * DAY : 30000)));
        k += 1;
      }
    }
    eventTypes = TYPES.map((value, i) => ({ non_active: false, value, totals: 1000 + i * 37, deleted: false, flow_hidden: false, hidden: i === 5, display: value }));
  };
  build();

  // The archive of the events uploaded in [from, to] (whole hours): one file
  // an hour, two when the hour has more than 20 events.
  const archive = (rows, from, to) => {
    const entries = [{ name: `${APP}/`, data: Buffer.alloc(0), method: 0 }];
    for (let h = from; h <= to; h += HOUR) {
      const inHour = rows.filter((e) => Date.parse(`${e.server_upload_time.replace(' ', 'T').slice(0, 23)}Z`) >= h && Date.parse(`${e.server_upload_time.replace(' ', 'T').slice(0, 23)}Z`) < h + HOUR);
      const files = inHour.length > 20 ? [inHour.slice(0, 20), inHour.slice(20)] : inHour.length ? [inHour] : [];
      files.forEach((part, i) => {
        const n = entries.length;
        entries.push({ name: `${APP}/${APP}_${day(h)}_${new Date(h).getUTCHours()}#${i}.json.gz`, data: zlib.gzipSync(part.map((e) => JSON.stringify(e)).join('\n')), method: n % 2 ? 8 : 0, descriptor: n % 3 === 0 });
      });
    }
    return zip(entries);
  };

  const signedIn = (req) => {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Basic ')) return { status: 401, text: 'Missing or malformed Basic authentication header' };
    if (auth !== `Basic ${Buffer.from(`${API_KEY}:${SECRET_KEY}`).toString('base64')}`) return { status: 403, text: 'Invalid API key or secret key' };
    return null;
  };

  const days = (req) => {
    const s = req.query.get('start');
    const e = req.query.get('end');
    if (!/^\d{8}$/.test(s || '') || !/^\d{8}$/.test(e || '')) return null;
    const out = [];
    for (let t = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)); t <= Date.UTC(+e.slice(0, 4), +e.slice(4, 6) - 1, +e.slice(6, 8)); t += DAY) out.push(day(t));
    return out;
  };

  const handler = (req) => {
    const no = signedIn(req);
    if (no) return no;
    if (req.path === '/api/2/export') {
      exports += 1;
      if (exports === 2) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { http_code: 429, type: 'rate', message: 'Too many export requests for this project: rate' } } };
      const s = req.query.get('start');
      const e = req.query.get('end');
      if (!/^\d{8}T\d{2}$/.test(s || '') || !/^\d{8}T\d{2}$/.test(e || '')) return { status: 400, text: 'start and end must be formatted YYYYMMDDTHH' };
      const from = hourOf(s);
      const to = hourOf(e);
      if (to < from || to - from > 365 * DAY) return { status: 400, text: 'The time range must be at most 365 days, end after start' };
      const rows = events.filter((ev) => {
        const t = Date.parse(`${ev.server_upload_time.replace(' ', 'T').slice(0, 23)}Z`);
        return t >= from && t < to + HOUR;
      });
      if (!rows.length) return { status: 404, text: 'Raw data files were not found.' };
      return { headers: { 'content-type': 'application/zip' }, text: archive(rows, from, to) };
    }
    if (req.path === '/api/2/events/list') return { json: { data: eventTypes } };
    if (req.path === '/api/3/annotations') {
      return {
        json: {
          data: [
            { id: 12345, start: `${day(START - 20 * DAY)}T07:00:00+00:00`, details: 'This marks the release of the new player', category: { id: 45678, name: 'Releases' }, end: `${day(START - 10 * DAY)}T07:00:00+01:00`, label: 'Player 4.0 release', chart_id: null },
            { id: 12346, start: `${day(START - 5 * DAY)}T00:00:00+00:00`, details: 'Winter campaign', category: { id: 45679, name: 'Marketing' }, end: null, label: 'Campaign', chart_id: null },
            { id: 12347, start: `${day(START)}T12:00:00+00:00`, details: 'Tracking fix for Song Played', category: null, end: null, label: 'Tracking fix', chart_id: 'abc123' },
          ],
        },
      };
    }
    if (req.path === '/api/3/cohorts') {
      const cohort = (id, name, size, archived) => ({ appId: APP, archived, definition: { version: 3, countGroup: { name: 'User', is_computed: false }, cohortType: 'UNIQUES', andClauses: [{ negated: false, orClauses: [{ type: 'event', time_type: 'rolling', time_value: 30, offset: 0, interval: 1, type_value: '_active', operator: '>=', operator_value: 1, group_by: [], metric: null }] }], referenceFrameTimeParams: {} }, description: `${name} (recorded)`, finished: true, id, name, owners: ['owner@example.com'], viewers: [], published: true, size, type: 'redshift', lastMod: Math.floor((START - 2 * DAY) / 1000), createdAt: Math.floor((START - 40 * DAY) / 1000), lastComputed: Math.floor((START - DAY) / 1000), hidden: false, metadata: null, view_count: null, popularity: null, last_viewed: null, chart_id: null, edit_id: null, is_predictive: false, is_official_content: false, location_id: null, shortcut_ids: [] });
      return { json: { cohorts: [cohort('coh_active30', 'Active in 30 days', 1830, false), cohort('coh_premium', 'Premium listeners', 412, true)] } };
    }
    if (req.path === '/api/2/users' || req.path === '/api/2/sessions/average') {
      const list = days(req);
      if (!list) return { status: 400, text: 'start and end are required, formatted YYYYMMDD' };
      const m = req.query.get('m') || 'active';
      const value = (d) => {
        const i = Math.round((Date.parse(d) - START) / DAY);
        if (req.path === '/api/2/sessions/average') return 312.5 + i;
        if (m === 'new') return 10 + i;
        return d === day(TODAY) ? activeToday : 100 + i * 3;
      };
      return { json: { data: { series: [list.map(value)], seriesMeta: req.path === '/api/2/users' ? ['All users'] : [{ segmentIndex: 0 }], xValues: list } } };
    }
    return { status: 404, text: 'Not found' };
  };

  return {
    config: { api_key: API_KEY, secret_key: SECRET_KEY, region: 'standard', start_date: day(START), window_hours: 24, include_cohorts: true },
    handler,
    reset: build,
    start: START,
    // 72 events uploaded in the 6 hours after the last ones, 5 more in one of
    // those hours that happened two days earlier, a new event type, and more
    // active users today.
    advance: () => {
      let k = 5000;
      for (let h = 60; h < 66; h += 1) {
        for (let j = 0; j < 12; j += 1) {
          const upload = START + h * HOUR + (j + 1) * 240000;
          events.push(event(k, upload, upload - 20000));
          k += 1;
        }
      }
      for (let j = 0; j < 5; j += 1) {
        const upload = START + 62 * HOUR + 3000000 + j * 1000;
        events.push(event(6000 + j, upload, upload - 2 * DAY));
      }
      eventTypes.push({ non_active: false, value: 'Podcast Followed', totals: 12, deleted: false, flow_hidden: false, hidden: false, display: 'Podcast Followed' });
      activeToday = 171;
    },
  };
};

module.exports = { createAmplitudeApi, zip };
