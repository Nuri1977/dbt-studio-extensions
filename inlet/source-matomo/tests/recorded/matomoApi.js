'use strict';
// Recorded Matomo Reporting API for the tests, written by hand in the shape of
// Matomo's API reference (developer.matomo.org/api-reference/reporting-api);
// NOT captured from a real instance. Every name in it is made up.
//
// POST /index.php with a form: module=API, method, format=JSON, token_auth and
// the method's parameters. Errors come back with HTTP 200 as
// { result: 'error', message }. A range of days (period=day&date=a,b) answers
// an object keyed by day. One 429 on the way.

const ORIGIN = 'https://analytics.example.com';
const TOKEN = 'matomo_recorded_token';
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createMatomoApi = () => {
  let calls = 0;
  const today = Math.floor(Date.now() / DAY) * DAY;
  const sites = [1, 2, 3].map((k) => ({ idsite: k, name: `Site ${k}`, main_url: `https://site${k}.example`, ts_created: '2024-02-03 04:05:06', timezone: 'UTC', currency: 'EUR', ecommerce: k === 1 ? 1 : 0, sitesearch: 1, type: 'website', group: '', exclude_unknown_urls: 0, creator_login: 'admin' }));
  // Matomo before 4 answers Goals.getGoals keyed by goal ID; later as a list.
  const goals = { 1: { 1: { idsite: 1, idgoal: 1, name: 'Signup', description: '', match_attribute: 'url', pattern: '/thanks', pattern_type: 'contains', case_sensitive: 0, allow_multiple: 0, revenue: 5, deleted: 0 }, 2: { idsite: 1, idgoal: 2, name: 'Buy', description: '', match_attribute: 'manually', pattern: '', pattern_type: '', case_sensitive: 0, allow_multiple: 1, revenue: 0, deleted: 0 } }, 3: [{ idsite: 3, idgoal: 1, name: 'Contact', description: 'Form sent', match_attribute: 'event_action', pattern: 'sent', pattern_type: 'exact', case_sensitive: 0, allow_multiple: 0, revenue: 0, deleted: 0 }] };
  let bump = 0;
  const v = (d, s) => 30 + ((d / DAY) % 11) + s + (d === today ? bump : 0);
  // Site 3 had no visits on three days.
  const empty = (d, s) => s === 3 && [10, 20, 25].includes((today - d) / DAY);
  const visits = { 1: [], 2: [], 3: [] };
  const T0 = today - 20 * DAY;
  const addVisit = (s, k) => {
    const last = Math.floor((T0 + k * 2 * 3600000) / 1000);
    visits[s].push({ idSite: s, idVisit: s * 100000 + k, visitorId: `v${k % 40}`, userId: null, visitorType: k % 3 ? 'returning' : 'new', visitCount: 1 + (k % 5), visitIp: '192.0.2.0', firstActionTimestamp: last - 300, lastActionTimestamp: last, serverTimestamp: last, visitDuration: 300, actions: 3, referrerType: 'search', referrerName: 'Search', referrerUrl: 'https://search.example', deviceType: 'Desktop', operatingSystem: 'Linux', browserName: 'Firefox', countryCode: 'mk', city: 'Skopje', goalConversions: k % 9 === 0 ? 1 : 0, actionDetails: [{ type: 'action', url: `https://site${s}.example/p${k % 4}`, timestamp: last - 300 }] });
  };
  for (const s of [1, 2, 3]) for (let k = 0; k < 150; k += 1) addVisit(s, k);

  const daysOf = (date) => {
    const [a, b] = date.split(',');
    const out = [];
    for (let d = Math.max(Date.parse(a), today - 89 * DAY); d <= Math.min(Date.parse(b), today); d += DAY) out.push(d);
    return out;
  };
  const handler = (req) => {
    const f = req.body || {};
    if (req.method !== 'POST' || req.query.get('token_auth')) return { status: 400, json: { result: 'error', message: 'Send the token in the POST body' } };
    if (f.module !== 'API' || f.format !== 'JSON') return { json: { result: 'error', message: 'Bad request' } };
    if (f.token_auth !== TOKEN) return { json: { result: 'error', message: 'Unable to authenticate with the provided token. It is either invalid or expired.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, text: 'Too many requests' };
    const s = Number(f.idSite);
    switch (f.method) {
      case 'SitesManager.getSitesWithAtLeastViewAccess': return { json: sites };
      case 'Goals.getGoals': return { json: goals[s] || [] };
      case 'VisitsSummary.get': return { json: Object.fromEntries(daysOf(f.date).map((d) => [day(d), empty(d, s) ? [] : { nb_uniq_visitors: v(d, s) - 4, nb_users: 0, nb_visits: v(d, s), nb_actions: v(d, s) * 3, nb_visits_converted: 2, bounce_count: 9, sum_visit_length: v(d, s) * 120, max_actions: 12, bounce_rate: '30%', nb_actions_per_visit: 3, avg_time_on_site: 120 }])) };
      case 'Actions.getPageUrls': return { json: Object.fromEntries(daysOf(f.date).map((d) => [day(d), empty(d, s) ? [] : ['/index', '/pricing'].map((label, k) => ({ label, url: `https://site${s}.example${label}`, nb_visits: v(d, s) - k * 10, nb_uniq_visitors: v(d, s) - k * 10 - 2, nb_hits: v(d, s) * 2, sum_time_spent: 600, avg_time_on_page: 40, bounce_rate: '20%', exit_rate: '35%' }))])) };
      case 'Referrers.getAll': return { json: Object.fromEntries(daysOf(f.date).map((d) => [day(d), empty(d, s) ? [] : [{ label: 'Search', referer_type: 2 }, { label: 'news.example', referer_type: 3 }].map((r, k) => ({ ...r, nb_visits: v(d, s) - k * 5, nb_uniq_visitors: 3, nb_actions: 9, bounce_count: 1, sum_visit_length: 400, nb_visits_converted: 0 }))])) };
      case 'Live.getLastVisitsDetails': {
        const min = Number(f.minTimestamp || 0);
        const rows = (visits[s] || []).filter((x) => x.lastActionTimestamp >= min).sort((a, b) => (f.filter_sort_order === 'asc' ? a.lastActionTimestamp - b.lastActionTimestamp : b.lastActionTimestamp - a.lastActionTimestamp));
        const off = Number(f.filter_offset || 0);
        return { json: rows.slice(off, off + Number(f.filter_limit || 10)) };
      }
      default: return { json: { result: 'error', message: `The method ${f.method} does not exist` } };
    }
  };
  return { token: TOKEN, today, day, handler, advance: () => { bump = 40; addVisit(1, 150); addVisit(1, 151); } };
};

module.exports = { createMatomoApi, ORIGIN };
