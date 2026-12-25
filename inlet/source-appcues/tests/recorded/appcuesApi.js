'use strict';
// Recorded Appcues public API (v2) for the tests, written by hand in the shape
// of Appcues' API reference (api.appcues.com/v2/docs); NOT captured from a real
// account. Every name in it is made up.
//
// Basic sign-in with an API key and secret, under /v2/accounts/{account_id}.
// The flow, checklist, pin and segment lists answer plain lists. Errors are
// { error }; one 429.

const ORIGIN = 'https://api.appcues.com';
const ACCOUNT = '91234';
const KEY = 'appcues_recorded_key';
const SECRET = 'appcues_recorded_secret';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createAppcuesApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const base = (kind, k) => ({ id: `${kind}-${k}`, name: `${kind} ${k}`, state: k % 3 ? 'PUBLISHED' : 'DRAFT', published: k % 3 !== 0, tags: k % 4 ? [] : [{ id: 't1', name: 'onboarding' }], createdAt: iso(T0 + k * HOUR), updatedAt: iso(T0 + k * HOUR + 60000), publishedAt: k % 3 ? iso(T0 + k * HOUR + 120000) : null, createdBy: 'u-1', updatedBy: 'u-2' });
  const flows = [];
  const addFlow = (k) => flows.push({ ...base('flow', k), frequency: k % 2 ? 'once' : 'every_time', previewUrl: `https://app.example/p${k}` });
  for (let k = 0; k < 24; k += 1) addFlow(k);
  const checklists = [0, 1].map((k) => ({ ...base('checklist', k), items: [{ label: 'Invite a teammate', flowId: 'flow-1' }] }));
  const pins = [0, 1, 2].map((k) => ({ ...base('pin', k), previewUrl: null }));
  const segments = [{ id: 'seg-1', name: 'Trial users', description: 'On a trial', conditions: { and: [{ property: { property: 'plan', operator: '==', value: 'trial' } }] }, createdAt: iso(T0), updatedAt: iso(T0) }];
  const handler = (req) => {
    const want = `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`;
    if (req.headers.authorization !== want) return { status: 401, json: { error: 'Invalid API key or secret' } };
    const m = /^\/v2\/accounts\/([^/]+)\/(flows|checklists|pins|segments)$/.exec(req.path);
    if (!m) return { status: 404, json: { error: 'Not found' } };
    if (m[1] !== ACCOUNT) return { status: 404, json: { error: 'Account not found' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    return { json: { flows, checklists, pins, segments }[m[2]] };
  };
  return { account: ACCOUNT, key: KEY, secret: SECRET, handler, advance: () => addFlow(24) };
};

module.exports = { createAppcuesApi, ORIGIN };
