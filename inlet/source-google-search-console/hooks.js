'use strict';
// Code the Google Search Console config cannot say on its own: the search
// analytics reports. searchAnalytics.query is a POST that answers the top
// rows for a set of dimensions, rowLimit (at most 25,000) at a time from
// startRow, for one search type. Each report is read here for one property
// (the slice), for each configured search type, from where the read starts to
// today, page by page. The reports with a query or page dimension are asked
// for one day at a time, as Google recommends to get as many rows as Search
// Console gives (it caps the rows of each day); the others (date, country,
// device) for the whole range at once. The requests go out the config's way
// (its address, the Google sign-in, HTTP retries).
//
// readByDate, readByQuery, readByPage, readByPageQuery, readByCountry,
// readByDevice   the reports, one record per row: the property, the search
//                type, the date, the other dimensions and the metrics
// verifiedSites  the properties of a sites list the account can read
// missingSites   the configured properties not among them

const DAY = 86400000;
let rowLimit = 25000;

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOfDay = (value) => {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  return Number.isFinite(t) ? Math.floor(t / DAY) * DAY : null;
};

const reader = (dimensions, perDay) =>
  async function* read({ config, vars, start, slice, send }) {
    const site = slice.parent.site_url;
    const path = `/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
    const today = Math.floor(Date.now() / DAY) * DAY;
    const from = startOfDay(start) ?? startOfDay(vars.earliest);
    const ranges = [];
    if (perDay) for (let d = from; d <= today; d += DAY) ranges.push([d, d]);
    else if (from <= today) ranges.push([from, today]);
    const others = dimensions.filter((d) => d !== 'date');
    for (const type of vars.search_types || ['web']) {
      for (const [a, b] of ranges) {
        for (let startRow = 0; ; startRow += rowLimit) {
          const res = await send({ // eslint-disable-line no-await-in-loop
            method: 'POST',
            path,
            json: { startDate: day(a), endDate: day(b), dimensions, type, dataState: config.data_state || 'final', rowLimit, startRow },
          });
          const rows = (res.body && res.body.rows) || [];
          for (const row of rows) {
            const keys = row.keys || [];
            const record = { site_url: site, search_type: type, date: keys[0], clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position ?? null };
            others.forEach((name, i) => { record[name] = keys[i + 1]; });
            yield record;
          }
          if (rows.length < rowLimit) break;
        }
      }
    }
  };

const verifiedSites = (entries) => (entries || []).filter((e) => e.permissionLevel !== 'siteUnverifiedUser').map((e) => e.siteUrl);

const missingSites = (entries, wanted) => {
  if (!wanted || !wanted.length) return null;
  const have = new Set(verifiedSites(entries));
  const missing = wanted.filter((s) => !have.has(s));
  return missing.length ? missing.join(', ') : null;
};

// Not a hook: the tests ask for smaller pages.
const setRowLimit = (n) => {
  rowLimit = n;
};

module.exports = {
  readByDate: reader(['date'], false),
  readByQuery: reader(['date', 'query'], true),
  readByPage: reader(['date', 'page'], true),
  readByPageQuery: reader(['date', 'page', 'query'], true),
  readByCountry: reader(['date', 'country'], false),
  readByDevice: reader(['date', 'device'], false),
  verifiedSites,
  missingSites,
  setRowLimit,
};
