'use strict';
// Recorded Insightly API (v3.1) for the tests, written by hand in the shape
// of Insightly's own API documentation (api.insightly.com/v3.1/Help); NOT
// captured from a real account. Every name, address and deal is made up.
//
// https://api.eu1.insightly.com/v3.1 (an account on the eu1 pod), HTTP Basic
// with the API key as the user and an empty password. Lists answer plain
// arrays and take top (at most 500) and skip; the /Search lists take
// updated_after_utc (ISO time, UTC). Fields are upper case; times are
// "YYYY-MM-DD HH:MM:SS" in UTC. Errors are { Message }; one 429 on the way.

const ORIGIN = 'https://api.eu1.insightly.com';
const KEY = 'recorded-insightly-key-0000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ut = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const fail = (status, message) => ({ status, json: { Message: message } });

const createInsightlyApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const base = (k, t) => ({ OWNER_USER_ID: 1 + (k % 6), VISIBLE_TO: 'EVERYONE', CUSTOMFIELDS: [{ FIELD_NAME: 'Region__c', FIELD_VALUE: k % 2 ? 'EMEA' : 'NA' }], TAGS: k % 3 ? [{ TAG_NAME: 'priority' }] : [], DATE_CREATED_UTC: ut(t - 30 * DAY), DATE_UPDATED_UTC: ut(t) });
  const make = {
    Contacts: (k, t) => ({ CONTACT_ID: 1000 + k, FIRST_NAME: `First${k}`, LAST_NAME: 'Person', EMAIL_ADDRESS: `c${k}@example.com`, PHONE: null, TITLE: 'Buyer', ORGANISATION_ID: 2000 + (k % 150), BACKGROUND: '', DATE_OF_BIRTH: null, ADDRESS_MAIL_CITY: 'Berlin', ADDRESS_MAIL_COUNTRY: 'Germany', ...base(k, t) }),
    Organisations: (k, t) => ({ ORGANISATION_ID: 2000 + k, ORGANISATION_NAME: `Org ${k}`, PHONE: null, WEBSITE: `https://org${k}.example`, BACKGROUND: '', ADDRESS_BILLING_CITY: 'Paris', ADDRESS_BILLING_COUNTRY: 'France', ...base(k, t) }),
    Opportunities: (k, t) => ({ OPPORTUNITY_ID: 3000 + k, OPPORTUNITY_NAME: `Deal ${k}`, OPPORTUNITY_DETAILS: '', OPPORTUNITY_STATE: ['OPEN', 'WON', 'LOST'][k % 3], OPPORTUNITY_VALUE: 1000 * (k + 1), BID_CURRENCY: 'EUR', BID_AMOUNT: 1000 * (k + 1), BID_TYPE: 'Fixed Bid', PROBABILITY: 50, FORECAST_CLOSE_DATE: '2027-01-31', ACTUAL_CLOSE_DATE: null, ORGANISATION_ID: 2000 + k, PIPELINE_ID: 7, STAGE_ID: 70 + (k % 4), CATEGORY_ID: null, ...base(k, t) }),
    Leads: (k, t) => ({ LEAD_ID: 4000 + k, FIRST_NAME: `Lead${k}`, LAST_NAME: 'Prospect', EMAIL: `lead${k}@example.com`, PHONE: null, TITLE: '', ORGANISATION_NAME: `Prospect Co ${k}`, LEAD_STATUS_ID: 1, LEAD_SOURCE_ID: 2, LEAD_RATING: 3, CONVERTED: k % 10 === 0, CONVERTED_CONTACT_ID: k % 10 ? null : 1000 + k, CONVERTED_DATE_UTC: k % 10 ? null : ut(t), RESPONSIBLE_USER_ID: 1, ...base(k, t) }),
    Projects: (k, t) => ({ PROJECT_ID: 5000 + k, PROJECT_NAME: `Rollout ${k}`, STATUS: k % 2 ? 'IN PROGRESS' : 'COMPLETED', PROJECT_DETAILS: '', OPPORTUNITY_ID: 3000 + k, STARTED_DATE: '2026-10-01', COMPLETED_DATE: null, PIPELINE_ID: null, STAGE_ID: null, CATEGORY_ID: null, RESPONSIBLE_USER_ID: 2, ...base(k, t) }),
    Tasks: (k, t) => ({ TASK_ID: 6000 + k, TITLE: `Call ${k}`, STATUS: k % 4 ? 'NOT STARTED' : 'COMPLETED', PRIORITY: 2, PERCENT_COMPLETE: k % 4 ? 0 : 100, DUE_DATE: ut(t + DAY), START_DATE: null, COMPLETED: k % 4 === 0, COMPLETED_DATE_UTC: k % 4 ? null : ut(t), PROJECT_ID: k % 2 ? 5000 + (k % 30) : null, MILESTONE_ID: null, RESPONSIBLE_USER_ID: 3, ASSIGNED_BY_USER_ID: 1, ...base(k, t) }),
  };
  // How many of each, updated every step, the newest two hours before UTC
  // midnight; contacts also have 40 updated two years ago.
  const plan = { Contacts: [1100, HOUR], Organisations: [150, 6 * HOUR], Opportunities: [90, 6 * HOUR], Leads: [300, 2 * HOUR], Projects: [30, DAY], Tasks: [600, HOUR] };
  const objects = {};
  for (const [name, [n, step]] of Object.entries(plan)) objects[name] = Array.from({ length: n }, (_, k) => make[name](k, MIDNIGHT - 2 * HOUR - (n - 1 - k) * step));
  for (let k = 0; k < 40; k += 1) objects.Contacts.push(make.Contacts(1100 + k, MIDNIGHT - 730 * DAY + k * HOUR));
  const users = Array.from({ length: 6 }, (_, k) => ({ USER_ID: 1 + k, FIRST_NAME: k ? `User${k}` : 'Ada', LAST_NAME: k ? 'Sales' : 'Lovelace', EMAIL_ADDRESS: k ? `u${k}@acme.example` : 'ada@acme.example', ACTIVE: k !== 5, ADMINISTRATOR: k === 0, ACCOUNT_OWNER: k === 0, TIMEZONE_ID: 'W. Europe Standard Time', DATE_CREATED_UTC: '2023-01-01 09:00:00', DATE_UPDATED_UTC: '2025-01-01 09:00:00' }));

  const page = (req, rows) => {
    const top = Number(req.query.get('top') || 100);
    if (top > 500) return fail(400, 'top must be at most 500');
    const skip = Number(req.query.get('skip') || 0);
    return { json: rows.slice(skip, skip + top) };
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `${KEY}:`) return fail(401, 'Authorization has been denied for this request.');
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { Message: 'API rate limit exceeded' } };
    const p = req.path.replace(/^\/v3\.1/, '');
    if (p === '/Users/Me') return { json: users[0] };
    if (p === '/Users') return page(req, users);
    const m = /^\/(\w+)\/Search$/.exec(p);
    if (m && objects[m[1]]) {
      const after = req.query.get('updated_after_utc');
      if (after && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(after)) return fail(400, 'updated_after_utc: invalid date');
      const cut = after ? ut(Date.parse(after)) : null;
      return page(req, objects[m[1]].filter((r) => !cut || r.DATE_UPDATED_UTC > cut));
    }
    return fail(404, `Not found: ${p}`);
  };

  return {
    key: KEY,
    handler,
    // Two contacts updated and a new one; a deal won.
    advance: () => {
      const now = Date.now();
      objects.Contacts[10].DATE_UPDATED_UTC = ut(now - 30 * MINUTE);
      objects.Contacts[11].DATE_UPDATED_UTC = ut(now - 20 * MINUTE);
      objects.Contacts.push(make.Contacts(5000, now - 10 * MINUTE));
      Object.assign(objects.Opportunities[0], { OPPORTUNITY_STATE: 'WON', DATE_UPDATED_UTC: ut(now - 5 * MINUTE) });
    },
  };
};

module.exports = { createInsightlyApi, ORIGIN };
