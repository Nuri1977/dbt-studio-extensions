'use strict';
// The Google Analytics 4 source of Rosetta Inlet: reads daily reports of one
// or more GA4 properties through the Google Analytics Data API (runReport):
// a daily overview, traffic sources, pages, devices, locations and events,
// and reports the user defines from any dimensions and metrics, custom
// ones included.
//
// Every report has the date as a dimension and is incremental by day. GA4
// keeps processing a day for up to two days, so each sync reads the last
// days again and the destination keeps the latest row per dimension values.

const API = 'https://analyticsdata.googleapis.com/v1beta';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

const REPORTS = [
  { name: 'daily_overview', dimensions: ['date'], metrics: ['totalUsers', 'activeUsers', 'newUsers', 'sessions', 'engagedSessions', 'screenPageViews', 'eventCount', 'keyEvents', 'totalRevenue', 'averageSessionDuration'] },
  { name: 'traffic_sources', dimensions: ['date', 'sessionSource', 'sessionMedium', 'sessionCampaignName'], metrics: ['sessions', 'totalUsers', 'newUsers', 'engagedSessions', 'engagementRate', 'averageSessionDuration', 'screenPageViews', 'keyEvents', 'totalRevenue'] },
  { name: 'pages', dimensions: ['date', 'hostName', 'pagePath'], metrics: ['screenPageViews', 'totalUsers', 'userEngagementDuration', 'bounceRate', 'keyEvents'] },
  { name: 'devices', dimensions: ['date', 'deviceCategory', 'operatingSystem', 'browser'], metrics: ['sessions', 'totalUsers', 'newUsers', 'engagedSessions', 'screenPageViews'] },
  { name: 'locations', dimensions: ['date', 'country', 'region', 'city'], metrics: ['sessions', 'totalUsers', 'newUsers', 'engagedSessions'] },
  { name: 'events', dimensions: ['date', 'eventName'], metrics: ['eventCount', 'totalUsers', 'eventValue', 'eventCountPerUser'] },
];

// Metric types of the built-in reports, as the API names them.
const METRIC_TYPES = {
  totalUsers: 'TYPE_INTEGER', activeUsers: 'TYPE_INTEGER', newUsers: 'TYPE_INTEGER', sessions: 'TYPE_INTEGER', engagedSessions: 'TYPE_INTEGER', screenPageViews: 'TYPE_INTEGER', eventCount: 'TYPE_INTEGER',
  keyEvents: 'TYPE_FLOAT', totalRevenue: 'TYPE_CURRENCY', averageSessionDuration: 'TYPE_SECONDS', engagementRate: 'TYPE_FLOAT', userEngagementDuration: 'TYPE_SECONDS', bounceRate: 'TYPE_FLOAT', eventValue: 'TYPE_FLOAT', eventCountPerUser: 'TYPE_FLOAT',
};

// Column names: GA4's camelCase as snake_case (sessionSource -> session_source).
const snake = (name) => name.replace(/:/g, '_').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

const metricSchema = (type) => (type === 'TYPE_INTEGER' ? { type: ['null', 'integer'] } : { type: ['null', 'number'] });
const toMetric = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
// GA4 dates are YYYYMMDD.
const toDay = (value) => (/^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value);

const propertyId = (id) => {
  const digits = String(id || '').trim().replace(/^properties\//, '');
  return /^\d+$/.test(digits) ? digits : null;
};

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-google-analytics',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Google Analytics 4',
    required: ['credentials', 'property_ids', 'start_date'],
    properties: {
      credentials: {
        title: 'Sign in with',
        type: 'object',
        order: 0,
        oneOf: [
          {
            title: 'Service account key',
            required: ['auth_type', 'service_account_key'],
            properties: {
              auth_type: { type: 'string', const: 'service_account', order: 0 },
              service_account_key: { type: 'string', title: 'Service account key (JSON)', description: 'The whole JSON key file of a Google Cloud service account. Add its email as a Viewer in GA4 (Admin → Property access management).', secret: true, multiline: true, order: 1 },
            },
          },
          {
            title: 'OAuth refresh token',
            required: ['auth_type', 'client_id', 'client_secret', 'refresh_token'],
            properties: {
              auth_type: { type: 'string', const: 'oauth', order: 0 },
              client_id: { type: 'string', title: 'OAuth client ID', order: 1 },
              client_secret: { type: 'string', title: 'OAuth client secret', secret: true, order: 2 },
              refresh_token: { type: 'string', title: 'Refresh token', description: `With the ${SCOPE} scope.`, secret: true, order: 3 },
            },
          },
        ],
      },
      property_ids: { type: 'array', items: { type: 'string' }, title: 'Property IDs', description: 'The numeric GA4 property IDs (Admin → Property details).', examples: [['123456789']], order: 1 },
      start_date: { type: 'string', title: 'Start date', description: 'Reports from this day (YYYY-MM-DD).', format: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$', order: 2 },
      end_date: { type: 'string', title: 'End date', description: 'Reports up to this day. Empty for today.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 3 },
      lookback_days: { type: 'integer', title: 'Days to read again', description: 'GA4 keeps processing a day for up to 48 hours; each incremental sync reads this many days before the last one again.', default: 3, minimum: 0, maximum: 60, order: 4 },
      window_days: { type: 'integer', title: 'Days per request', default: 30, minimum: 1, maximum: 365, order: 5 },
      reports: { type: 'array', items: { type: 'string', enum: REPORTS.map((r) => r.name) }, title: 'Reports', description: `Which built-in reports to offer. Empty for all: ${REPORTS.map((r) => r.name).join(', ')}.`, default: [], order: 6 },
      custom_reports: {
        type: 'array',
        title: 'Custom reports',
        description: 'More tables, each from the dimensions and metrics you pick (up to 9 and 10). The date is always added as a dimension.',
        default: [],
        order: 7,
        items: {
          type: 'object',
          title: 'Report',
          required: ['name', 'metrics'],
          properties: {
            name: { type: 'string', title: 'Table name', pattern: '^[a-z][a-z0-9_]*$', examples: ['landing_pages'], order: 0 },
            dimensions: { type: 'array', items: { type: 'string' }, title: 'Dimensions', description: 'API names, for example landingPage, customEvent:plan.', default: [], order: 1 },
            metrics: { type: 'array', items: { type: 'string' }, title: 'Metrics', description: 'API names, for example sessions, keyEvents.', order: 2 },
          },
        },
      },
    },
  },
});

const GOOGLE_ERROR = (status, body) => (body && body.error && (body.error.message || body.error.status)) || '';

const createGa4Source = (inlet) => {
  const { Source, Stream } = inlet.kit;
  const http = inlet.kit.http;
  const clients = new WeakMap();

  const client = (config) => {
    if (clients.has(config)) return clients.get(config);
    const c = config.credentials || {};
    const token = c.auth_type === 'oauth'
      ? http.refreshTokenAuth({ tokenUrl: TOKEN_URL, clientId: c.client_id, clientSecret: c.client_secret, refreshToken: c.refresh_token })
      : http.serviceAccountAuth({ key: c.service_account_key, scopes: [SCOPE] });
    const call = async (method, path, json, signal) =>
      (await http.request({ method, url: `${API}/${path}`, json, headers: { authorization: `Bearer ${await token()}` }, signal, errorText: GOOGLE_ERROR }).catch((error) => {
        if (error.status === 403) error.message = `${error.message}${token.clientEmail ? ` (add ${token.clientEmail} as a Viewer of the property)` : ''}`;
        throw error;
      })).body;
    const metadata = new Map();
    const getMetadata = async (property) => {
      if (!metadata.has(property)) metadata.set(property, await call('GET', `properties/${property}/metadata`));
      return metadata.get(property);
    };
    const out = { call, getMetadata, token };
    clients.set(config, out);
    return out;
  };

  const properties = (config) => {
    const ids = (config.property_ids || []).map(propertyId);
    const bad = (config.property_ids || []).filter((_, i) => !ids[i]);
    if (bad.length) throw http.configError(`Not GA4 property IDs: ${bad.join(', ')} (use the number from Admin → Property details)`);
    if (!ids.length) throw http.configError('Give at least one GA4 property ID.');
    return ids;
  };

  class ReportStream extends Stream {
    // def: { name, dimensions, metrics, types: { metric: TYPE_... } }
    constructor(def, config) {
      const dimensions = def.dimensions.includes('date') ? def.dimensions : ['date', ...def.dimensions];
      const props = { property_id: { type: 'string' } };
      for (const d of dimensions) props[snake(d)] = d === 'date' ? { type: 'string', format: 'date' } : { type: ['null', 'string'] };
      for (const m of def.metrics) props[snake(m)] = metricSchema(def.types[m]);
      super({
        name: def.name,
        primaryKey: ['property_id', ...dimensions.map(snake)].map((k) => [k]),
        cursorField: ['date'],
        sourceDefinedCursor: true,
        recordsSortedByCursor: false,
        jsonSchema: { type: 'object', properties: props },
      });
      this.def = { ...def, dimensions };
      this.config = config;
    }

    async *streamSlices({ syncMode, streamState }) {
      const today = http.isoDay(Date.now());
      const end = this.config.end_date && this.config.end_date < today ? this.config.end_date : today;
      const start = syncMode === 'incremental'
        ? http.reportStartDay({ savedDay: streamState && streamState.date, startDate: this.config.start_date, lookbackDays: this.config.lookback_days === undefined ? 3 : this.config.lookback_days })
        : this.config.start_date;
      for (const w of http.dayWindows(start, end, this.config.window_days || 30)) yield w;
    }

    async *readRecords({ streamSlice, signal }) {
      const c = client(this.config);
      const limit = this.pageSize || 100000;
      for (const property of properties(this.config)) {
        let offset = 0;
        for (;;) {
          // eslint-disable-next-line no-await-in-loop
          const res = await c.call('POST', `properties/${property}:runReport`, {
            dateRanges: [{ startDate: streamSlice.start, endDate: streamSlice.end }],
            dimensions: this.def.dimensions.map((name) => ({ name })),
            metrics: this.def.metrics.map((name) => ({ name })),
            orderBys: [{ dimension: { dimensionName: 'date' } }],
            keepEmptyRows: false,
            returnPropertyQuota: false,
            limit,
            offset,
          }, signal);
          const dims = (res.dimensionHeaders || []).map((h) => h.name);
          const mets = (res.metricHeaders || []).map((h) => ({ name: h.name, type: h.type || this.def.types[h.name] }));
          const rows = res.rows || [];
          for (const r of rows) {
            const out = { property_id: property };
            dims.forEach((d, i) => {
              const v = r.dimensionValues && r.dimensionValues[i] ? r.dimensionValues[i].value : null;
              out[snake(d)] = d === 'date' ? toDay(v) : v;
            });
            mets.forEach((m, i) => {
              out[snake(m.name)] = toMetric(r.metricValues && r.metricValues[i] ? r.metricValues[i].value : null);
            });
            yield out;
          }
          offset += rows.length;
          if (!rows.length || offset >= Number(res.rowCount || 0)) break;
        }
      }
    }
  }

  // Checks custom reports against a property's metadata and returns the
  // types of their metrics.
  const customTypes = async (config) => {
    const custom = config.custom_reports || [];
    if (!custom.length) return {};
    const meta = await client(config).getMetadata(properties(config)[0]);
    const dims = new Set((meta.dimensions || []).map((d) => d.apiName));
    const mets = new Map((meta.metrics || []).map((m) => [m.apiName, m.type]));
    for (const r of custom) {
      const unknownDims = (r.dimensions || []).filter((d) => !dims.has(d));
      const unknownMets = (r.metrics || []).filter((m) => !mets.has(m));
      if (unknownDims.length || unknownMets.length) {
        throw http.configError(`Custom report ${r.name}: ${[...unknownDims.map((d) => `no dimension ${d}`), ...unknownMets.map((m) => `no metric ${m}`)].join(', ')} in this property`);
      }
      if ((r.dimensions || []).filter((d) => d !== 'date').length > 8) throw http.configError(`Custom report ${r.name}: at most 8 dimensions besides the date`);
      if ((r.metrics || []).length > 10) throw http.configError(`Custom report ${r.name}: at most 10 metrics`);
    }
    return Object.fromEntries(mets);
  };

  class Ga4Source extends Source {
    constructor() {
      super({
        type: 'source-google-analytics',
        displayName: 'Google Analytics 4',
        description: 'Reads daily reports of GA4 properties: overview, traffic sources, pages, devices, locations, events and your own reports.',
        icon: inlet.kit.badgeIcon('GA4', '#e37400'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      const c = client(config);
      const names = [];
      for (const property of properties(config)) {
        // eslint-disable-next-line no-await-in-loop
        await c.call('POST', `properties/${property}:runReport`, { dateRanges: [{ startDate: 'yesterday', endDate: 'today' }], metrics: [{ name: 'sessions' }], limit: 1 });
        names.push(property);
      }
      await customTypes(config);
      return [true, `Read ${names.length === 1 ? 'property' : 'properties'} ${names.join(', ')}${c.token.clientEmail ? ` as ${c.token.clientEmail}` : ''}.`];
    }

    async streams(config) {
      const wanted = config.reports && config.reports.length ? REPORTS.filter((r) => config.reports.includes(r.name)) : REPORTS;
      const types = { ...METRIC_TYPES, ...(await customTypes(config)) };
      return [
        ...wanted.map((def) => new ReportStream({ ...def, types }, config)),
        ...(config.custom_reports || []).map((r) => new ReportStream({ name: r.name, dimensions: r.dimensions || [], metrics: r.metrics, types }, config)),
      ];
    }
  }

  return new Ga4Source();
};

module.exports = { createGa4Source, REPORTS, METRIC_TYPES, snake, toDay, toMetric, propertyId, spec, SCOPE };
