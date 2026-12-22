'use strict';
// Code the Amplitude config cannot say on its own.
//
// - readEvents: the Export API answers with a zip archive of gzipped files
//   of newline-delimited JSON (one event a line), or 404 when the hours asked
//   for have no data. The core reads answers as text, which would spoil the
//   archive's bytes, so this hook sends the request itself (to the config's
//   host, with the same Basic sign-in, retrying 429 and 5xx the core's way)
//   and unpacks the archive with Node's own zlib.
// - unzip: a small zip reader (stored and deflated entries, data
//   descriptors, zip64 sizes), enough for Amplitude's archives.
// - dailySeries: the Dashboard REST API gives a day series as two lists
//   (xValues and series[0]); this makes one record a day of them.
// - utc: Amplitude writes some times without a zone (they are UTC).

const zlib = require('node:zlib');

const HOUR = 3600000;

// 'YYYYMMDDTHH', the Export API's hour.
const exportHour = (ms) => new Date(ms).toISOString().slice(0, 13).replace(/-/g, '');

// ------------------------------------------------------------------- zip

const findEndOfDirectory = (buf) => {
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i -= 1) if (buf.readUInt32LE(i) === 0x06054b50) return i;
  throw new Error('the export is not a zip archive (no end of central directory)');
};

// The entries of a zip archive: [{ name, data }] (folders left out).
const unzip = (buf) => {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf); // eslint-disable-line no-param-reassign
  const end = findEndOfDirectory(buf);
  let count = buf.readUInt16LE(end + 10);
  let offset = buf.readUInt32LE(end + 16);
  // zip64: the real count and offset are in the zip64 end record.
  if ((count === 0xffff || offset === 0xffffffff) && end >= 20 && buf.readUInt32LE(end - 20) === 0x07064b50) {
    const end64 = Number(buf.readBigUInt64LE(end - 12));
    count = Number(buf.readBigUInt64LE(end64 + 32));
    offset = Number(buf.readBigUInt64LE(end64 + 48));
  }
  const out = [];
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('the export zip has a broken central directory');
    const method = buf.readUInt16LE(offset + 10);
    let compressed = buf.readUInt32LE(offset + 20);
    let size = buf.readUInt32LE(offset + 24);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    let local = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
    // zip64 extra field: the sizes and offset that did not fit, in order.
    for (let e = offset + 46 + nameLength; e < offset + 46 + nameLength + extraLength; ) {
      const id = buf.readUInt16LE(e);
      const length = buf.readUInt16LE(e + 2);
      if (id === 0x0001) {
        let p = e + 4;
        if (size === 0xffffffff) { size = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (compressed === 0xffffffff) { compressed = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (local === 0xffffffff) local = Number(buf.readBigUInt64LE(p));
      }
      e += 4 + length;
    }
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue; // eslint-disable-line no-continue
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`the export zip has a broken entry (${name})`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compressed);
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error(`the export zip uses compression method ${method}, which this source cannot read (${name})`);
    if (data.length !== size) throw new Error(`the export zip entry ${name} is ${data.length} bytes, not ${size}`);
    out.push({ name, data });
  }
  return out;
};

// The events of one export archive: every file gunzipped, one event a line.
function* eventsOfArchive(buf) {
  for (const entry of unzip(buf)) {
    const text = (entry.data[0] === 0x1f && entry.data[1] === 0x8b ? zlib.gunzipSync(entry.data) : entry.data).toString('utf8');
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t) continue; // eslint-disable-line no-continue
      try {
        yield JSON.parse(t);
      } catch (error) {
        throw new Error(`Amplitude's export file ${entry.name} has a line that is not JSON: ${t.slice(0, 120)}`);
      }
    }
  }
}

// ---------------------------------------------------------------- events

// One window of the events stream: the hours from slice.start up to (not
// including) slice.end, both whole hours.
async function* readEvents({ config, vars, slice, signal, http, logger }) {
  const from = Date.parse(slice && slice.start);
  const to = Date.parse(slice && slice.end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to - from < HOUR) return;
  const url = `https://${vars.host}/api/2/export`;
  const query = { start: exportHour(from), end: exportHour(to - HOUR) };
  const authorization = `Basic ${Buffer.from(`${String(config.api_key || '').trim()}:${String(config.secret_key || '').trim()}`).toString('base64')}`;
  const target = http.resolveUrl(http.withQuery(url, query));
  let response;
  for (let attempt = 1; ; attempt += 1) {
    try {
      response = await fetch(target, { headers: { authorization, accept: 'application/zip' }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(600000)]) : AbortSignal.timeout(600000) }); // eslint-disable-line no-await-in-loop
    } catch (error) {
      if ((signal && signal.aborted) || attempt > 5) throw new http.HttpError(`GET ${new URL(url).host}: ${error.cause && error.cause.message ? error.cause.message : error.message}`, { url, failureType: 'transient_error' });
      await http.sleep(http.retryDelay(attempt, null), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    if ((response.status === 429 || response.status >= 500) && attempt <= 5) {
      await response.arrayBuffer().catch(() => null); // eslint-disable-line no-await-in-loop
      if (logger && logger.info) logger.info(`Amplitude answered ${response.status} for the export of ${query.start} to ${query.end}; waiting to try again`);
      await http.sleep(http.retryDelay(attempt, response), signal); // eslint-disable-line no-await-in-loop
      continue; // eslint-disable-line no-continue
    }
    break;
  }
  // 404: no data in these hours.
  if (response.status === 404) {
    await response.arrayBuffer().catch(() => null);
    return;
  }
  if (response.status !== 200) {
    const text = (await response.text().catch(() => '')).slice(0, 300);
    const hint = response.status === 400 ? ' (an export over 6 GB is refused: lower Hours per export request)' : response.status === 401 || response.status === 403 ? ' (check the API key and secret key)' : response.status === 504 ? ' (the export timed out: lower Hours per export request)' : '';
    throw new http.HttpError(`${new URL(url).host} answered ${response.status} for the export of ${query.start} to ${query.end}${text ? `: ${text}` : ''}${hint}`, { status: response.status, body: text, url });
  }
  const archive = Buffer.from(await response.arrayBuffer());
  yield* eventsOfArchive(archive);
}

// -------------------------------------------------------------- dashboard

// { data: { xValues: [days], series: [[values]] } } -> [{ date, value }]
const dailySeries = (body) => {
  const data = (body && body.data) || {};
  const days = Array.isArray(data.xValues) ? data.xValues : [];
  const values = Array.isArray(data.series) && Array.isArray(data.series[0]) ? data.series[0] : [];
  return days.map((date, i) => ({ date, value: values[i] ?? null }));
};

// '2024-03-01 10:00:00.123000' or '2024-03-01T10:00:00' -> UTC ISO text; a
// time that names its zone, a number or nothing stays as it is.
const utc = (value) => {
  if (typeof value !== 'string' || !value.trim()) return value ?? null;
  const text = value.trim();
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?$/.exec(text);
  return m ? `${m[1]}T${m[2]}${m[3] ? m[3].slice(0, 4) : ''}Z` : text;
};

module.exports = { readEvents, unzip, eventsOfArchive, dailySeries, utc, exportHour };
