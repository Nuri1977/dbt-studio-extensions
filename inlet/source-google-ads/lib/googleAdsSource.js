'use strict';
// The Google Ads source of Rosetta Inlet: reads accounts, campaigns, ad
// groups, ads and keywords, their daily performance, and any GAQL query the
// user writes, through the Google Ads API (REST, googleAds:search).
//
// One table per stream, with the rows of every customer account picked and a
// customer_id column. Daily report streams are incremental by day: each sync
// reads from the last day it saved, less a few days to read again (clicks
// and costs settle and conversions come in late), and the destination keeps
// the latest row per key.

const API = 'https://googleads.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DEFAULT_VERSION = 'v26';

// Column types of the built-in streams' fields: i whole number (Google sends
// 64-bit numbers as text), n number, s text, b true/false, d day, l list.
const FIELD_TYPES = {
  'customer.id': 'i', 'customer.descriptive_name': 's', 'customer.currency_code': 's', 'customer.time_zone': 's', 'customer.manager': 'b', 'customer.test_account': 'b', 'customer.auto_tagging_enabled': 'b', 'customer.status': 's',
  'campaign.id': 'i', 'campaign.name': 's', 'campaign.status': 's', 'campaign.serving_status': 's', 'campaign.advertising_channel_type': 's', 'campaign.advertising_channel_sub_type': 's', 'campaign.bidding_strategy_type': 's', 'campaign.campaign_budget': 's', 'campaign_budget.amount_micros': 'i',
  'ad_group.id': 'i', 'ad_group.name': 's', 'ad_group.status': 's', 'ad_group.type': 's', 'ad_group.cpc_bid_micros': 'i',
  'ad_group_ad.ad.id': 'i', 'ad_group_ad.ad.name': 's', 'ad_group_ad.ad.type': 's', 'ad_group_ad.ad.final_urls': 'l', 'ad_group_ad.status': 's', 'ad_group_ad.policy_summary.approval_status': 's',
  'ad_group_criterion.criterion_id': 'i', 'ad_group_criterion.keyword.text': 's', 'ad_group_criterion.keyword.match_type': 's', 'ad_group_criterion.status': 's', 'ad_group_criterion.negative': 'b', 'ad_group_criterion.quality_info.quality_score': 'i',
  'segments.date': 'd', 'segments.device': 's', 'segments.ad_network_type': 's',
  'metrics.impressions': 'i', 'metrics.clicks': 'i', 'metrics.cost_micros': 'i', 'metrics.conversions': 'n', 'metrics.conversions_value': 'n', 'metrics.all_conversions': 'n', 'metrics.interactions': 'i', 'metrics.video_views': 'i', 'metrics.ctr': 'n', 'metrics.average_cpc': 'n',
};

const METRICS = ['metrics.impressions', 'metrics.clicks', 'metrics.cost_micros', 'metrics.conversions', 'metrics.conversions_value', 'metrics.all_conversions', 'metrics.interactions', 'metrics.video_views', 'metrics.ctr', 'metrics.average_cpc'];

const BUILT_IN = [
  { name: 'accounts', from: 'customer', fields: ['customer.id', 'customer.descriptive_name', 'customer.currency_code', 'customer.time_zone', 'customer.manager', 'customer.test_account', 'customer.auto_tagging_enabled', 'customer.status'], key: ['customer_id'] },
  { name: 'campaigns', from: 'campaign', fields: ['campaign.id', 'campaign.name', 'campaign.status', 'campaign.serving_status', 'campaign.advertising_channel_type', 'campaign.advertising_channel_sub_type', 'campaign.bidding_strategy_type', 'campaign.campaign_budget', 'campaign_budget.amount_micros'], key: ['customer_id', 'campaign_id'] },
  { name: 'ad_groups', from: 'ad_group', fields: ['ad_group.id', 'ad_group.name', 'ad_group.status', 'ad_group.type', 'ad_group.cpc_bid_micros', 'campaign.id'], key: ['customer_id', 'ad_group_id'] },
  { name: 'ads', from: 'ad_group_ad', fields: ['ad_group_ad.ad.id', 'ad_group_ad.ad.name', 'ad_group_ad.ad.type', 'ad_group_ad.ad.final_urls', 'ad_group_ad.status', 'ad_group_ad.policy_summary.approval_status', 'ad_group.id', 'campaign.id'], key: ['customer_id', 'ad_group_id', 'ad_group_ad_ad_id'] },
  { name: 'keywords', from: 'ad_group_criterion', fields: ['ad_group_criterion.criterion_id', 'ad_group_criterion.keyword.text', 'ad_group_criterion.keyword.match_type', 'ad_group_criterion.status', 'ad_group_criterion.negative', 'ad_group_criterion.quality_info.quality_score', 'ad_group.id', 'campaign.id'], where: "ad_group_criterion.type = 'KEYWORD'", key: ['customer_id', 'ad_group_id', 'ad_group_criterion_criterion_id'] },
  { name: 'campaign_stats_daily', from: 'campaign', fields: ['segments.date', 'campaign.id', 'campaign.name', ...METRICS], key: ['customer_id', 'campaign_id', 'date'] },
  { name: 'ad_group_stats_daily', from: 'ad_group', fields: ['segments.date', 'ad_group.id', 'ad_group.name', 'campaign.id', ...METRICS], key: ['customer_id', 'ad_group_id', 'date'] },
  { name: 'ad_stats_daily', from: 'ad_group_ad', fields: ['segments.date', 'ad_group_ad.ad.id', 'ad_group.id', 'campaign.id', ...METRICS], key: ['customer_id', 'ad_group_id', 'ad_group_ad_ad_id', 'date'] },
  { name: 'keyword_stats_daily', from: 'keyword_view', fields: ['segments.date', 'ad_group_criterion.criterion_id', 'ad_group_criterion.keyword.text', 'ad_group.id', 'campaign.id', ...METRICS], key: ['customer_id', 'ad_group_id', 'ad_group_criterion_criterion_id', 'date'] },
];

// The column a field becomes: metrics.clicks -> clicks, segments.date ->
// date, campaign.id -> campaign_id, ad_group_ad.ad.id -> ad_group_ad_ad_id.
const columnName = (path) => {
  if (path.startsWith('metrics.') || path.startsWith('segments.')) return path.split('.').slice(1).join('_');
  return path.split('.').join('_');
};

// The JSON key of a field in a search result: snake_case parts as camelCase.
const camel = (part) => part.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const valueAtPath = (row, path) => path.split('.').reduce((v, part) => (v === undefined || v === null ? undefined : v[camel(part)]), row);

const JSON_TYPE = { i: 'integer', n: 'number', s: 'string', b: 'boolean' };
const columnSchema = (code) => {
  if (code === 'd') return { type: ['null', 'string'], format: 'date' };
  if (code === 'l' || code === 'j') return { type: ['null', 'array', 'object'], 'x-inlet-type': 'json' };
  return { type: ['null', JSON_TYPE[code] || 'string'] };
};

// The type of a field from the field service's data_type and is_repeated.
const codeOfDataType = (dataType, repeated) => {
  if (repeated) return 'l';
  switch (dataType) {
    case 'INT32':
    case 'INT64':
    case 'UINT64':
      return 'i';
    case 'DOUBLE':
    case 'FLOAT':
      return 'n';
    case 'BOOLEAN':
      return 'b';
    case 'DATE':
      return 'd';
    case 'MESSAGE':
      return 'j';
    default:
      return 's'; // STRING, ENUM, RESOURCE_NAME
  }
};

const toValue = (code, v) => {
  if (v === undefined || v === null) return null;
  if (code === 'i') {
    if (typeof v === 'number') return v;
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : String(v);
  }
  if (code === 'n') return typeof v === 'number' ? v : Number(v);
  return v;
};

// The fields of a GAQL query: SELECT a, b FROM resource [...].
const parseGaql = (query) => {
  const m = /^\s*SELECT\s+([\s\S]+?)\s+FROM\s+([a-z_]+)\b([\s\S]*)$/i.exec(String(query || ''));
  if (!m) return null;
  const rest = m[3];
  if (/\bsegments\.date\s+(BETWEEN|DURING|[<>=])/i.test(rest)) return { error: 'leave segments.date out of WHERE: the dates come from the start date and the sync' };
  if (/\b(LIMIT|ORDER\s+BY|PARAMETERS)\b/i.test(rest)) return { error: 'leave ORDER BY, LIMIT and PARAMETERS out' };
  return { fields: m[1].split(',').map((s) => s.trim()).filter(Boolean), from: m[2], where: (/\bWHERE\s+([\s\S]+)$/i.exec(rest) || [])[1] };
};

const digits = (id) => String(id || '').replace(/-/g, '').trim();

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-google-ads',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Google Ads',
    required: ['developer_token', 'client_id', 'client_secret', 'refresh_token', 'start_date'],
    properties: {
      developer_token: { type: 'string', title: 'Developer token', description: 'From the API Center of a Google Ads manager account (Tools → API Center).', secret: true, order: 0 },
      client_id: { type: 'string', title: 'OAuth client ID', description: 'Of a Google Cloud OAuth client with the Google Ads API on.', order: 1 },
      client_secret: { type: 'string', title: 'OAuth client secret', secret: true, order: 2 },
      refresh_token: { type: 'string', title: 'Refresh token', description: 'For a Google user with access to the accounts, with the https://www.googleapis.com/auth/adwords scope.', secret: true, order: 3 },
      customer_ids: { type: 'array', items: { type: 'string' }, title: 'Customer IDs', description: 'Accounts to read, like 123-456-7890. Empty for every account the user can reach directly (manager accounts are left out).', default: [], order: 4 },
      login_customer_id: { type: 'string', title: 'Manager account ID', description: 'When access comes through a manager account: its ID.', pattern: '^([0-9-]{10,12})?$', order: 5 },
      start_date: { type: 'string', title: 'Start date', description: 'Reports from this day (YYYY-MM-DD).', format: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$', examples: ['2026-01-01'], order: 6 },
      end_date: { type: 'string', title: 'End date', description: 'Reports up to this day. Empty for today.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 7 },
      lookback_days: { type: 'integer', title: 'Days to read again', description: 'Each incremental sync reads this many days before the last one again, for late conversions.', default: 14, minimum: 0, maximum: 90, order: 8 },
      window_days: { type: 'integer', title: 'Days per request', default: 30, minimum: 1, maximum: 365, order: 9 },
      custom_queries: {
        type: 'array',
        title: 'Custom queries',
        description: 'Each is one more table. With segments.date in the SELECT, it is read by day and can be incremental.',
        default: [],
        order: 10,
        items: {
          type: 'object',
          title: 'Query',
          required: ['name', 'query'],
          properties: {
            name: { type: 'string', title: 'Table name', pattern: '^[a-z][a-z0-9_]*$', examples: ['search_terms_daily'], order: 0 },
            query: { type: 'string', title: 'GAQL query', multiline: true, examples: ['SELECT search_term_view.search_term, segments.date, metrics.clicks FROM search_term_view'], order: 1 },
            primary_key: { type: 'string', title: 'Key columns', description: 'Columns that identify a row, separated by commas, for keeping the latest row per key, for example customer_id, ad_group_id, search_term_view_search_term, date.', order: 2 },
          },
        },
      },
      api_version: { type: 'string', title: 'API version', default: DEFAULT_VERSION, pattern: '^v\\d+$', order: 11 },
    },
  },
});

// Google's error, as one line: the first error's message and code.
const GOOGLE_ERROR = (status, body) => {
  const e = body && body.error;
  if (!e) return typeof body === 'string' ? body.slice(0, 200) : '';
  const first = e.details && e.details.flatMap((d) => d.errors || [])[0];
  if (first) {
    const code = first.errorCode ? Object.entries(first.errorCode).map(([k, v]) => `${k} ${v}`)[0] : '';
    return `${first.message}${code ? ` (${code})` : ''}`;
  }
  return e.message || e.status || '';
};

const createGoogleAdsSource = (inlet) => {
  const { Source, Stream } = inlet.kit;
  const http = inlet.kit.http;
  const clients = new WeakMap();

  const client = (config) => {
    if (clients.has(config)) return clients.get(config);
    const token = http.refreshTokenAuth({ tokenUrl: TOKEN_URL, clientId: config.client_id, clientSecret: config.client_secret, refreshToken: config.refresh_token });
    const version = config.api_version || DEFAULT_VERSION;
    const call = async (method, path, json, signal) => {
      const headers = { authorization: `Bearer ${await token()}`, 'developer-token': config.developer_token };
      if (config.login_customer_id) headers['login-customer-id'] = digits(config.login_customer_id);
      return (await http.request({ method, url: `${API}/${version}/${path}`, json, headers, signal, errorText: GOOGLE_ERROR })).body;
    };
    // Every row of a query for one customer, page by page.
    async function* search(customerId, query, signal) {
      let pageToken;
      do {
        const page = await call('POST', `customers/${customerId}/googleAds:search`, { query, ...(pageToken ? { pageToken } : {}) }, signal); // eslint-disable-line no-await-in-loop
        for (const row of page.results || []) yield row;
        pageToken = page.nextPageToken;
      } while (pageToken);
    }
    let customers = null;
    const listCustomers = async () => {
      if (customers) return customers;
      const wanted = (config.customer_ids || []).map(digits).filter(Boolean);
      const ids = wanted.length ? wanted : ((await call('GET', 'customers:listAccessibleCustomers')).resourceNames || []).map((r) => r.split('/')[1]);
      const out = [];
      for (const id of ids) {
        let info = null;
        // eslint-disable-next-line no-await-in-loop
        for await (const row of search(id, 'SELECT customer.id, customer.descriptive_name, customer.manager, customer.currency_code, customer.time_zone FROM customer')) info = row.customer;
        if (info && info.manager && !wanted.length) continue; // eslint-disable-line no-continue
        out.push({ id, name: info ? info.descriptiveName : '', manager: !!(info && info.manager), timeZone: info && info.timeZone });
      }
      customers = out;
      return out;
    };
    // Types of fields from the field service, for custom queries.
    const fieldTypes = async (paths) => {
      const quoted = paths.map((p) => `'${p.replace(/'/g, '')}'`).join(', ');
      const res = await call('POST', 'googleAdsFields:search', { query: `SELECT name, data_type, is_repeated WHERE name IN (${quoted})` });
      return Object.fromEntries((res.results || []).map((r) => [r.name, codeOfDataType(r.dataType, r.isRepeated)]));
    };
    const c = { call, search, listCustomers, fieldTypes };
    clients.set(config, c);
    return c;
  };

  class GaqlStream extends Stream {
    // def: { name, from, fields, where, key, types }
    constructor(def, config) {
      const daily = def.fields.includes('segments.date');
      const properties = { customer_id: { type: 'integer' } };
      for (const path of def.fields) properties[columnName(path)] = columnSchema(def.types[path] || 's');
      super({
        name: def.name,
        primaryKey: def.key ? def.key.map((k) => [k]) : null,
        cursorField: daily ? ['date'] : [],
        sourceDefinedCursor: daily,
        incremental: daily,
        recordsSortedByCursor: false,
        jsonSchema: { type: 'object', properties },
      });
      this.def = def;
      this.config = config;
      this.daily = daily;
    }

    async *streamSlices({ syncMode, streamState }) {
      if (!this.daily) {
        yield null;
        return;
      }
      const today = http.isoDay(Date.now());
      const end = this.config.end_date && this.config.end_date < today ? this.config.end_date : today;
      const start = syncMode === 'incremental'
        ? http.reportStartDay({ savedDay: streamState && streamState.date, startDate: this.config.start_date, lookbackDays: this.config.lookback_days })
        : this.config.start_date;
      for (const w of http.dayWindows(start, end, this.config.window_days || 30)) yield w;
    }

    query(slice) {
      const where = [];
      if (this.def.where) where.push(`(${this.def.where})`);
      if (slice) where.push(`segments.date BETWEEN '${slice.start}' AND '${slice.end}'`);
      return `SELECT ${this.def.fields.join(', ')} FROM ${this.def.from}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${slice ? ' ORDER BY segments.date' : ''}`;
    }

    async *readRecords({ streamSlice, signal }) {
      const c = client(this.config);
      const query = this.query(streamSlice);
      for (const customer of await c.listCustomers()) {
        if (customer.manager && this.def.from !== 'customer') continue; // eslint-disable-line no-continue
        for await (const row of c.search(customer.id, query, signal)) {
          const out = { customer_id: Number(customer.id) };
          for (const path of this.def.fields) out[columnName(path)] = toValue(this.def.types[path] || 's', valueAtPath(row, path));
          yield out;
        }
      }
    }
  }

  class GoogleAdsSource extends Source {
    constructor() {
      super({
        type: 'source-google-ads',
        displayName: 'Google Ads',
        description: 'Reads accounts, campaigns, ad groups, ads, keywords and their daily performance, and your own GAQL queries, from Google Ads.',
        icon: inlet.kit.badgeIcon('GAds', '#1a73e8'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      for (const q of config.custom_queries || []) {
        const parsed = parseGaql(q.query);
        if (!parsed) return [false, `Custom query ${q.name}: it must be SELECT ... FROM ...`];
        if (parsed.error) return [false, `Custom query ${q.name}: ${parsed.error}`];
      }
      const customers = await client(config).listCustomers();
      if (!customers.length) return [false, 'The user reaches no Google Ads account that is not a manager account. Put the customer IDs in.'];
      return [true, `${customers.length} account${customers.length === 1 ? '' : 's'}: ${customers.map((c) => `${c.name || c.id} (${c.id})`).join(', ')}.`];
    }

    async streams(config) {
      const out = BUILT_IN.map((def) => new GaqlStream({ ...def, types: FIELD_TYPES }, config));
      const custom = config.custom_queries || [];
      if (custom.length) {
        const parsed = custom.map((q) => ({ q, p: parseGaql(q.query) }));
        const bad = parsed.find((x) => !x.p || x.p.error);
        if (bad) throw http.configError(`Custom query ${bad.q.name}: ${bad.p ? bad.p.error : 'it must be SELECT ... FROM ...'}`);
        const paths = [...new Set(parsed.flatMap((x) => x.p.fields))];
        const types = { ...FIELD_TYPES, ...(await client(config).fieldTypes(paths)) };
        for (const { q, p } of parsed) {
          const key = String(q.primary_key || '').split(',').map((k) => k.trim()).filter(Boolean);
          out.push(new GaqlStream({ name: q.name, from: p.from, fields: p.fields, where: p.where, key: key.length ? key : null, types }, config));
        }
      }
      return out;
    }
  }

  return new GoogleAdsSource();
};

module.exports = { createGoogleAdsSource, columnName, camel, valueAtPath, parseGaql, codeOfDataType, toValue, BUILT_IN, FIELD_TYPES, spec, DEFAULT_VERSION };
