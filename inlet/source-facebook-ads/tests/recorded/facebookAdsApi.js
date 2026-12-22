'use strict';
// Recorded Meta Marketing API (Graph API) for the tests: ad accounts, their
// campaigns, adsets, ads and adcreatives edges (fields=, limit=, cursor
// paging with paging.next, filtering on updated_time), and the insights edge
// (level=, time_range=, time_increment=1, breakdowns=), in the documented
// JSON shape: ids and numbers as text, times as 2026-03-01T10:00:00+0000,
// actions as lists. Two ad accounts with daily insights from 2026-10-01.
// Not captured from a real account.

const TOKEN = 'EAArecordedSystemUserToken';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const fbTime = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000');
const T0 = Date.parse('2026-06-01T09:00:00Z');
const FIRST_DAY = '2026-10-01';

const ACCOUNTS = [
  { id: 'act_101', account_id: '101', name: 'Rosetta Shop', account_status: 1, currency: 'EUR', timezone_name: 'Europe/Skopje', amount_spent: '1234567', balance: '0', spend_cap: '0', business: { id: '9001', name: 'Rosetta Labs' }, created_time: fbTime(T0 - 300 * DAY) },
  { id: 'act_202', account_id: '202', name: 'Rosetta Brand', account_status: 1, currency: 'EUR', timezone_name: 'Europe/Skopje', amount_spent: '765432', balance: '0', spend_cap: '0', business: { id: '9001', name: 'Rosetta Labs' }, created_time: fbTime(T0 - 200 * DAY) },
];

const build = () => {
  const d = { campaigns: [], adsets: [], ads: [], adcreatives: [], bump: {} };
  for (const a of ACCOUNTS) for (let c = 1; c <= 3; c += 1) addCampaign(d, a.account_id, c, FIRST_DAY, T0 + c * DAY);
  return d;
};

function addCampaign(d, accountId, c, since, updated) {
  const cid = `${accountId}0${c}`;
  d.campaigns.push({ account_id: accountId, since, id: cid, name: `Campaign ${c}`, objective: c % 2 ? 'OUTCOME_SALES' : 'OUTCOME_TRAFFIC', status: 'ACTIVE', effective_status: 'ACTIVE', configured_status: 'ACTIVE', buying_type: 'AUCTION', bid_strategy: 'LOWEST_COST_WITHOUT_CAP', daily_budget: String(c * 5000), budget_remaining: String(c * 4000), special_ad_categories: [], start_time: fbTime(updated - 2 * DAY), created_time: fbTime(updated - 2 * DAY), updated_time: fbTime(updated) });
  for (let s = 1; s <= 2; s += 1) {
    const sid = `${cid}0${s}`;
    d.adsets.push({ account_id: accountId, since, id: sid, name: `Ad set ${c}.${s}`, campaign_id: cid, status: 'ACTIVE', effective_status: 'ACTIVE', optimization_goal: 'OFFSITE_CONVERSIONS', billing_event: 'IMPRESSIONS', bid_amount: '150', targeting: { geo_locations: { countries: ['MK', 'AL'] }, age_min: 18, age_max: 54 }, start_time: fbTime(updated - DAY), created_time: fbTime(updated - DAY), updated_time: fbTime(updated) });
    for (let k = 1; k <= 2; k += 1) {
      const aid = `${sid}0${k}`;
      d.ads.push({ account_id: accountId, since, id: aid, name: `Ad ${c}.${s}.${k}`, campaign_id: cid, adset_id: sid, status: 'ACTIVE', effective_status: 'ACTIVE', configured_status: 'ACTIVE', creative: { id: `${aid}9` }, tracking_specs: [{ 'action.type': ['offsite_conversion'], fb_pixel: ['555'] }], created_time: fbTime(updated), updated_time: fbTime(updated) });
      d.adcreatives.push({ account_id: accountId, since, id: `${aid}9`, name: `Creative ${aid}`, title: 'Winter sale', body: 'Up to 40% off', status: 'ACTIVE', object_type: 'SHARE', call_to_action_type: 'SHOP_NOW', thumbnail_url: `https://scontent.example.com/${aid}.jpg`, url_tags: 'utm_source=facebook', object_story_spec: { page_id: '777', link_data: { link: 'https://shop.example.com' } } });
    }
  }
}

const daysBetween = (start, end) => {
  const out = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += DAY) out.push(iso(t));
  return out;
};
const COUNTRIES = ['MK', 'AL'];
const AGE_GENDER = [['18-24', 'female'], ['18-24', 'male'], ['25-34', 'female'], ['25-34', 'male']];

const metrics = (seed, day, bump = 0) => {
  const n = (Number(seed) * 13 + Number(day.replace(/-/g, '')) * 3) % 1009;
  const impressions = 200 + n;
  const clicks = 3 + (n % 29);
  const spend = (clicks * (0.35 + (n % 7) / 20)).toFixed(2);
  const purchases = (n % 4) + bump;
  return {
    impressions: String(impressions), reach: String(Math.floor(impressions * 0.8)), frequency: String((impressions / Math.floor(impressions * 0.8)).toFixed(6)), clicks: String(clicks), unique_clicks: String(clicks - 1), inline_link_clicks: String(Math.max(1, clicks - 2)),
    spend, cpc: (Number(spend) / clicks).toFixed(6), cpm: ((Number(spend) / impressions) * 1000).toFixed(6), ctr: ((clicks / impressions) * 100).toFixed(6), unique_ctr: (((clicks - 1) / impressions) * 100).toFixed(6),
    actions: [{ action_type: 'link_click', value: String(Math.max(1, clicks - 2)) }, { action_type: 'purchase', value: String(purchases) }],
    action_values: [{ action_type: 'purchase', value: (purchases * 24.9).toFixed(2) }],
    cost_per_action_type: [{ action_type: 'link_click', value: (Number(spend) / Math.max(1, clicks - 2)).toFixed(6) }],
  };
};

// Insights rows of a level from start to end, with breakdowns.
const insightRows = (d, accountId, level, start, end, breakdowns = []) => {
  const account = ACCOUNTS.find((a) => a.account_id === accountId);
  const objects = level === 'campaign' ? d.campaigns : level === 'adset' ? d.adsets : level === 'ad' ? d.ads : [{ account_id: accountId, since: FIRST_DAY, id: accountId }];
  const splits = breakdowns.join(',') === 'country' ? COUNTRIES.map((country) => ({ country })) : breakdowns.join(',') === 'age,gender' ? AGE_GENDER.map(([age, gender]) => ({ age, gender })) : breakdowns.length ? [Object.fromEntries(breakdowns.map((b) => [b, 'unknown']))] : [{}];
  const out = [];
  for (const day of daysBetween(start, end)) {
    for (const o of objects.filter((x) => x.account_id === accountId && day >= x.since)) {
      const campaign = level === 'campaign' ? o : d.campaigns.find((c) => c.id === o.campaign_id);
      const adset = level === 'adset' ? o : level === 'ad' ? d.adsets.find((s) => s.id === o.adset_id) : null;
      splits.forEach((split, si) => {
        out.push({
          account_id: accountId, account_name: account.name, account_currency: 'EUR',
          ...(campaign && level !== 'account' ? { campaign_id: campaign.id, campaign_name: campaign.name, objective: campaign.objective } : {}),
          ...(adset ? { adset_id: adset.id, adset_name: adset.name } : {}),
          ...(level === 'ad' ? { ad_id: o.id, ad_name: o.name } : {}),
          ...metrics(`${o.id}${si}`, day, d.bump[`${o.id}|${day}`] || 0),
          ...split,
          date_start: day,
          date_stop: day,
        });
      });
    }
  }
  return out;
};

const project = (o, fields) => Object.fromEntries(fields.filter((f) => o[f] !== undefined).map((f) => [f, o[f]]));
const metaError = (status, message, code, type = 'OAuthException', subcode) => ({ status, json: { error: { message, type, code, ...(subcode ? { error_subcode: subcode } : {}), fbtrace_id: 'Arecorded' } } });

const createFacebookAdsApi = () => {
  let d = build();
  const handler = (req) => {
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '') || req.query.get('access_token');
    if (auth !== TOKEN) return metaError(400, 'Error validating access token: Session has expired.', 190, 'OAuthException', 463);
    const m = /^\/v\d+\.\d+\/(act_\d+)(?:\/(campaigns|adsets|ads|adcreatives|insights))?$/.exec(req.path);
    if (!m) return metaError(400, `Unsupported get request. Object with ID '${req.path.split('/').pop()}' does not exist`, 100, 'GraphMethodException', 33);
    const account = ACCOUNTS.find((a) => a.id === m[1]);
    if (!account) return metaError(400, `Unsupported get request. Object with ID '${m[1]}' does not exist, cannot be loaded due to missing permissions`, 100, 'GraphMethodException', 33);
    const fields = String(req.query.get('fields') || 'id').split(',');
    if (!m[2]) return { json: project(account, fields) };
    let rows;
    if (m[2] === 'insights') {
      const range = JSON.parse(req.query.get('time_range') || 'null');
      if (!range) return metaError(400, 'time_range is required in this recording', 100, 'OAuthException');
      if (req.query.get('time_increment') !== '1') return metaError(400, 'expected time_increment=1', 100);
      const breakdowns = (req.query.get('breakdowns') || '').split(',').filter(Boolean);
      rows = insightRows(d, account.account_id, req.query.get('level') || 'account', range.since, range.until, breakdowns).map((r) => project(r, [...fields, ...breakdowns, 'date_start', 'date_stop']));
    } else {
      rows = d[m[2]].filter((o) => o.account_id === account.account_id);
      const filtering = JSON.parse(req.query.get('filtering') || '[]');
      for (const f of filtering) {
        if (f.field === 'updated_time' && f.operator === 'GREATER_THAN') rows = rows.filter((o) => Date.parse(o.updated_time.replace('+0000', 'Z')) / 1000 > Number(f.value));
      }
      rows = rows.map((o) => project(o, fields));
    }
    const limit = Number(req.query.get('limit') || 25);
    const after = req.query.get('after') ? Number(Buffer.from(req.query.get('after'), 'base64').toString()) : 0;
    const page = rows.slice(after, after + limit);
    const cursor = (n) => Buffer.from(String(n)).toString('base64');
    const paging = { cursors: { before: cursor(after), after: cursor(after + page.length) } };
    if (after + limit < rows.length) {
      const next = new URL(`https://graph.facebook.com${req.path}`);
      for (const [k, v] of req.query) if (k !== 'after') next.searchParams.set(k, v);
      next.searchParams.set('after', cursor(after + limit));
      paging.next = next.toString();
    }
    return { json: { data: page, paging } };
  };
  return {
    token: TOKEN,
    handler,
    // A campaign renamed, a new campaign (with its ad sets and ads) that started today, and late purchases yesterday.
    advance: () => {
      const now = Date.now() - 60000;
      const c = d.campaigns[0];
      c.name = 'Campaign 1 (winter)';
      c.updated_time = fbTime(now);
      addCampaign(d, '101', 4, iso(Date.now()), now);
      d.bump[`${d.ads[0].id}|${iso(Date.now() - DAY)}`] = 3;
    },
    count: (level, start, end, breakdowns) => ACCOUNTS.reduce((s, a) => s + insightRows(d, a.account_id, level, start, end, breakdowns).length, 0),
    entities: (edge) => d[edge].length,
    reset: () => {
      d = build();
    },
  };
};

module.exports = { createFacebookAdsApi, TOKEN };
