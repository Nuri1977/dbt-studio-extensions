'use strict';
// The Facebook Ads source of Rosetta Inlet: reads ad accounts, campaigns, ad
// sets, ads and creatives, and their daily insights (impressions, reach,
// clicks, spend, actions), from Meta's Marketing API (the Graph API), for
// one or more ad accounts.
//
// Campaigns, ad sets and ads are incremental on updated_time. Insights are
// read by day, in windows of a few days; each sync reads the last days again
// (Meta's attribution changes a day's actions for up to 28 days), and the
// destination keeps the latest row per ad and day.

const GRAPH = 'https://graph.facebook.com';
const DEFAULT_VERSION = 'v26.0';

// Column types: s text, i whole number, n number, t time, d day, j JSON.
const ENTITIES = {
  ad_accounts: { edge: null, fields: { id: 's', account_id: 's', name: 's', account_status: 'i', currency: 's', timezone_name: 's', amount_spent: 'i', balance: 'i', spend_cap: 'i', business: 'j', created_time: 't' }, key: 'id' },
  campaigns: { edge: 'campaigns', fields: { id: 's', name: 's', account_id: 's', objective: 's', status: 's', effective_status: 's', configured_status: 's', buying_type: 's', bid_strategy: 's', daily_budget: 'i', lifetime_budget: 'i', budget_remaining: 'i', special_ad_categories: 'j', start_time: 't', stop_time: 't', created_time: 't', updated_time: 't' }, key: 'id', cursor: 'updated_time' },
  ad_sets: { edge: 'adsets', fields: { id: 's', name: 's', account_id: 's', campaign_id: 's', status: 's', effective_status: 's', optimization_goal: 's', billing_event: 's', bid_amount: 'i', daily_budget: 'i', lifetime_budget: 'i', budget_remaining: 'i', targeting: 'j', start_time: 't', end_time: 't', created_time: 't', updated_time: 't' }, key: 'id', cursor: 'updated_time' },
  ads: { edge: 'ads', fields: { id: 's', name: 's', account_id: 's', campaign_id: 's', adset_id: 's', status: 's', effective_status: 's', configured_status: 's', creative: 'j', tracking_specs: 'j', conversion_specs: 'j', created_time: 't', updated_time: 't' }, key: 'id', cursor: 'updated_time' },
  ad_creatives: { edge: 'adcreatives', fields: { id: 's', name: 's', account_id: 's', title: 's', body: 's', status: 's', object_type: 's', call_to_action_type: 's', thumbnail_url: 's', image_url: 's', url_tags: 's', object_story_spec: 'j', asset_feed_spec: 'j' }, key: 'id' },
};

const INSIGHT_FIELDS = {
  account_id: 's', account_name: 's', account_currency: 's', campaign_id: 's', campaign_name: 's', adset_id: 's', adset_name: 's', ad_id: 's', ad_name: 's',
  date_start: 'd', date_stop: 'd', objective: 's', impressions: 'i', reach: 'i', frequency: 'n', clicks: 'i', unique_clicks: 'i', inline_link_clicks: 'i', spend: 'n', cpc: 'n', cpm: 'n', ctr: 'n', unique_ctr: 'n',
  actions: 'j', action_values: 'j', cost_per_action_type: 'j', video_play_actions: 'j', video_p100_watched_actions: 'j', purchase_roas: 'j',
};
const LEVEL_IDS = { account: ['account_id'], campaign: ['account_id', 'campaign_id'], adset: ['account_id', 'adset_id'], ad: ['account_id', 'ad_id'] };
const LEVEL_DROP = { account: ['campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name'], campaign: ['adset_id', 'adset_name', 'ad_id', 'ad_name'], adset: ['ad_id', 'ad_name'], ad: [] };
const BREAKDOWN_TYPES = { age: 's', gender: 's', country: 's', region: 's', dma: 's', publisher_platform: 's', platform_position: 's', device_platform: 's', impression_device: 's', hourly_stats_aggregated_by_advertiser_time_zone: 's' };

const BUILT_IN_INSIGHTS = [
  { name: 'ads_insights', level: 'ad', breakdowns: [] },
  { name: 'campaigns_insights', level: 'campaign', breakdowns: [] },
  { name: 'ads_insights_by_country', level: 'ad', breakdowns: ['country'] },
  { name: 'ads_insights_by_age_gender', level: 'ad', breakdowns: ['age', 'gender'] },
];

const columnSchema = (code) => {
  switch (code) {
    case 't': return { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' };
    case 'd': return { type: ['null', 'string'], format: 'date' };
    case 'j': return { type: ['null', 'object', 'array'], 'x-inlet-type': 'json' };
    case 'i': return { type: ['null', 'integer'] };
    case 'n': return { type: ['null', 'number'] };
    default: return { type: ['null', 'string'] };
  }
};

// Meta writes times as 2026-03-01T10:00:00+0000.
const isoTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(t) ? new Date(t).toISOString() : value;
};

const toValue = (code, v) => {
  if (v === undefined || v === null || v === '') return null;
  if (code === 'i') {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : String(v);
  }
  if (code === 'n') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  if (code === 't') return isoTime(v);
  return v;
};

const accountRef = (id) => {
  const digits = String(id || '').trim().replace(/^act_/, '');
  return /^\d+$/.test(digits) ? `act_${digits}` : null;
};

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-facebook-ads',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Facebook Ads',
    required: ['access_token', 'account_ids', 'start_date'],
    properties: {
      access_token: { type: 'string', title: 'Access token', description: 'A system user token from Meta Business Settings (or a long-lived user token) with the ads_read permission on the ad accounts.', secret: true, order: 0 },
      account_ids: { type: 'array', items: { type: 'string' }, title: 'Ad account IDs', description: 'The numbers from Ads Manager, with or without act_.', examples: [['1234567890']], order: 1 },
      start_date: { type: 'string', title: 'Start date', description: 'Insights from this day (YYYY-MM-DD). Meta keeps insights for 37 months.', format: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$', order: 2 },
      end_date: { type: 'string', title: 'End date', description: 'Insights up to this day. Empty for today.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 3 },
      lookback_days: { type: 'integer', title: 'Days to read again', description: 'Each incremental sync reads this many days of insights before the last one again, as attribution changes them.', default: 28, minimum: 0, maximum: 90, order: 4 },
      window_days: { type: 'integer', title: 'Days per insights request', default: 7, minimum: 1, maximum: 90, order: 5 },
      action_attribution_windows: { type: 'array', items: { type: 'string' }, title: 'Attribution windows', description: 'For actions and action values, for example 7d_click, 1d_view. Empty for the ad account default.', default: [], order: 6 },
      custom_insights: {
        type: 'array',
        title: 'Custom insights',
        description: 'More insights tables, each with its own level, fields and breakdowns. Read by day.',
        default: [],
        order: 7,
        items: {
          type: 'object',
          title: 'Insights table',
          required: ['name', 'level'],
          properties: {
            name: { type: 'string', title: 'Table name', pattern: '^[a-z][a-z0-9_]*$', examples: ['adsets_insights_by_platform'], order: 0 },
            level: { type: 'string', title: 'Level', enum: ['account', 'campaign', 'adset', 'ad'], default: 'ad', order: 1 },
            fields: { type: 'array', items: { type: 'string' }, title: 'Fields', description: 'Empty for the usual ones (impressions, reach, clicks, spend, actions ...).', default: [], order: 2 },
            breakdowns: { type: 'array', items: { type: 'string' }, title: 'Breakdowns', description: 'For example publisher_platform, platform_position.', default: [], order: 3 },
          },
        },
      },
      api_version: { type: 'string', title: 'API version', default: DEFAULT_VERSION, pattern: '^v\\d+\\.\\d+$', order: 8 },
    },
  },
});

const META_ERROR = (status, body) => {
  const e = body && body.error;
  if (!e) return '';
  return `${e.message}${e.code ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''}`;
};
// Rate limits come as HTTP 400 with these codes.
const RATE_LIMIT_CODES = new Set([4, 17, 32, 341, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);

const createFacebookAdsSource = (inlet) => {
  const { Source, Stream } = inlet.kit;
  const http = inlet.kit.http;

  const client = (config) => {
    const version = config.api_version || DEFAULT_VERSION;
    const get = async (pathOrUrl, query, signal) => {
      const url = /^https?:/.test(pathOrUrl) ? pathOrUrl : `${GRAPH}/${version}/${pathOrUrl}`;
      try {
        return (await http.request({
          url,
          query,
          signal,
          headers: { authorization: `Bearer ${config.access_token}` },
          errorText: META_ERROR,
          retryOn: (response, body) => !!(body && body.error && (RATE_LIMIT_CODES.has(body.error.code) || body.error.is_transient)),
          retryBaseMs: 5000,
        })).body;
      } catch (error) {
        const code = error.body && error.body.error && error.body.error.code;
        if (code === 190 || code === 200 || code === 10 || code === 100) error.failureType = 'config_error';
        throw error;
      }
    };
    // Every row of an edge, following paging.next.
    async function* list(path, query, signal) {
      let page = await get(path, query, signal);
      for (;;) {
        for (const row of page.data || []) yield row;
        const next = page.paging && page.paging.next;
        if (!next || !(page.data || []).length) return;
        page = await get(next, undefined, signal); // eslint-disable-line no-await-in-loop
      }
    }
    return { get, list };
  };

  const accounts = (config) => {
    const refs = (config.account_ids || []).map(accountRef);
    const bad = (config.account_ids || []).filter((_, i) => !refs[i]);
    if (bad.length) throw http.configError(`Not ad account IDs: ${bad.join(', ')}`);
    if (!refs.length) throw http.configError('Give at least one ad account ID.');
    return refs;
  };

  class EntityStream extends Stream {
    constructor(name, config) {
      const def = ENTITIES[name];
      super({
        name,
        primaryKey: def.key,
        cursorField: def.cursor ? [def.cursor] : [],
        sourceDefinedCursor: !!def.cursor,
        incremental: !!def.cursor,
        recordsSortedByCursor: false,
        jsonSchema: { type: 'object', properties: Object.fromEntries(Object.entries(def.fields).map(([k, c]) => [k, k === def.key ? { type: 'string' } : columnSchema(c)])) },
      });
      this.def = def;
      this.config = config;
    }

    async *readRecords({ syncMode, streamState, signal }) {
      const c = client(this.config);
      const fields = Object.keys(this.def.fields);
      const row = (o) => Object.fromEntries(fields.map((k) => [k, toValue(this.def.fields[k], o[k])]));
      for (const account of accounts(this.config)) {
        if (!this.def.edge) {
          yield row(await c.get(account, { fields: fields.join(',') }, signal)); // eslint-disable-line no-await-in-loop
          continue; // eslint-disable-line no-continue
        }
        const query = { fields: fields.join(','), limit: 200 };
        const since = syncMode === 'incremental' && streamState && streamState[this.def.cursor];
        if (since) query.filtering = JSON.stringify([{ field: this.def.cursor, operator: 'GREATER_THAN', value: Math.floor(Date.parse(since) / 1000) - 1 }]);
        for await (const o of c.list(`${account}/${this.def.edge}`, query, signal)) yield row(o);
      }
    }
  }

  class InsightsStream extends Stream {
    // def: { name, level, fields (names; empty for the usual), breakdowns }
    constructor(def, config) {
      const fields = (def.fields && def.fields.length ? def.fields : Object.keys(INSIGHT_FIELDS)).filter((f) => !LEVEL_DROP[def.level].includes(f));
      for (const f of ['account_id', ...LEVEL_IDS[def.level], 'date_start', 'date_stop']) if (!fields.includes(f)) fields.push(f);
      const properties = {};
      for (const f of fields) properties[f] = columnSchema(INSIGHT_FIELDS[f] || 's');
      for (const b of def.breakdowns || []) properties[b] = columnSchema(BREAKDOWN_TYPES[b] || 's');
      super({
        name: def.name,
        primaryKey: [...new Set([...LEVEL_IDS[def.level], ...(def.breakdowns || []), 'date_start'])].map((k) => [k]),
        cursorField: ['date_start'],
        sourceDefinedCursor: true,
        recordsSortedByCursor: false,
        jsonSchema: { type: 'object', properties },
      });
      this.def = def;
      this.fields = fields;
      this.config = config;
    }

    async *streamSlices({ syncMode, streamState }) {
      const today = http.isoDay(Date.now());
      const end = this.config.end_date && this.config.end_date < today ? this.config.end_date : today;
      const start = syncMode === 'incremental'
        ? http.reportStartDay({ savedDay: streamState && streamState.date_start, startDate: this.config.start_date, lookbackDays: this.config.lookback_days === undefined ? 28 : this.config.lookback_days })
        : this.config.start_date;
      for (const w of http.dayWindows(start, end, this.config.window_days || 7)) yield w;
    }

    async *readRecords({ streamSlice, signal }) {
      const c = client(this.config);
      const types = { ...INSIGHT_FIELDS, ...BREAKDOWN_TYPES };
      const columns = [...this.fields, ...(this.def.breakdowns || [])];
      for (const account of accounts(this.config)) {
        const query = {
          level: this.def.level,
          fields: this.fields.filter((f) => f !== 'date_start' && f !== 'date_stop').join(','),
          time_range: JSON.stringify({ since: streamSlice.start, until: streamSlice.end }),
          time_increment: 1,
          limit: 500,
        };
        if (this.def.breakdowns && this.def.breakdowns.length) query.breakdowns = this.def.breakdowns.join(',');
        if (this.config.action_attribution_windows && this.config.action_attribution_windows.length) query.action_attribution_windows = JSON.stringify(this.config.action_attribution_windows);
        for await (const o of c.list(`${account}/insights`, query, signal)) {
          yield Object.fromEntries(columns.map((k) => [k, toValue(types[k] || 's', o[k])]));
        }
      }
    }
  }

  class FacebookAdsSource extends Source {
    constructor() {
      super({
        type: 'source-facebook-ads',
        displayName: 'Facebook Ads',
        description: 'Reads ad accounts, campaigns, ad sets, ads, creatives and daily insights from Meta ads (Facebook and Instagram).',
        icon: inlet.kit.badgeIcon('FB', '#1877f2'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      const c = client(config);
      const names = [];
      for (const account of accounts(config)) {
        let a;
        try {
          a = await c.get(account, { fields: 'name,account_status,currency' }); // eslint-disable-line no-await-in-loop
        } catch (error) {
          const code = error.body && error.body.error && error.body.error.code;
          if (code === 190) return [false, `Meta refused the access token: ${META_ERROR(error.status, error.body)}`];
          if (code === 100 || code === 200 || code === 10) return [false, `${account}: ${META_ERROR(error.status, error.body)}`];
          throw error;
        }
        names.push(`${a.name || account} (${account}${a.account_status !== 1 ? `, status ${a.account_status}` : ''})`);
      }
      for (const q of config.custom_insights || []) {
        if (!LEVEL_IDS[q.level]) return [false, `Insights table ${q.name}: level must be account, campaign, adset or ad`];
      }
      return [true, `${names.length} ad account${names.length === 1 ? '' : 's'}: ${names.join(', ')}.`];
    }

    async streams(config) {
      return [
        ...Object.keys(ENTITIES).map((name) => new EntityStream(name, config)),
        ...BUILT_IN_INSIGHTS.map((def) => new InsightsStream(def, config)),
        ...(config.custom_insights || []).map((def) => new InsightsStream({ ...def, level: def.level || 'ad' }, config)),
      ];
    }
  }

  return new FacebookAdsSource();
};

module.exports = { createFacebookAdsSource, ENTITIES, INSIGHT_FIELDS, BUILT_IN_INSIGHTS, isoTime, toValue, accountRef, spec, DEFAULT_VERSION };
