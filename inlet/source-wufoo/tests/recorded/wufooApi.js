'use strict';
// Recorded Wufoo API (v3) for the tests, written by hand in the shape of
// Wufoo's API documentation (wufoo.github.io/docs); NOT captured from a real
// account. Every name in it is made up.
//
// Basic auth (API key, password footastic) on https://<subdomain>.wufoo.com/api/v3.
// forms.json, reports.json and users.json answer every row at once; a form's
// entries.json takes pageStart and pageSize (100 at most). Flags come as "0"
// or "1". Errors are { HTTPCode, Text }; one 429 on the way.

const ORIGIN = 'https://acme.wufoo.com';
const KEY = 'AAAA-BBBB-CCCC-DDDD';
const t = '2026-11-02 09:00:00';

const createWufooApi = () => {
  let calls = 0;
  const forms = ['z1abc', 'z2def'].map((Hash, k) => ({ Hash, Name: `Form ${k}`, Description: '', Url: `form-${k}`, Email: '', IsPublic: '1', Language: 'english', StartDate: '2000-01-01 12:00:00', EndDate: '2030-01-01 12:00:00', EntryLimit: '0', DateCreated: t, DateUpdated: t }));
  const fields = { z1abc: [{ ID: 'EntryId', Title: 'Entry Id', Type: 'text', IsRequired: '0' }, { ID: 'Field1', Title: 'Name', Type: 'shortname', IsRequired: '1', Page: '1', SubFields: [{ ID: 'Field1', Label: 'First' }, { ID: 'Field2', Label: 'Last' }] }, { ID: 'Field3', Title: 'Rating', Type: 'radio', IsRequired: '0', Page: '1', Choices: [{ Label: 'Good' }, { Label: 'Bad' }] }], z2def: [{ ID: 'Field1', Title: 'Email', Type: 'email', IsRequired: '1', Page: '1' }] };
  const entries = { z1abc: Array.from({ length: 150 }, (_, k) => ({ EntryId: String(k + 1), Field1: 'Ada', Field2: `Stone ${k}`, Field3: k % 2 ? 'Good' : 'Bad', DateCreated: t, CreatedBy: 'public', DateUpdated: '', UpdatedBy: null })), z2def: Array.from({ length: 5 }, (_, k) => ({ EntryId: String(k + 1), Field1: `ada${k}@example.com`, DateCreated: t, CreatedBy: 'public', DateUpdated: '', UpdatedBy: null })) };
  const reports = [{ Hash: 'r1xyz', Name: 'Ratings', Description: '', Url: 'ratings', IsPublic: '0', DateCreated: t, DateUpdated: t }];
  const users = [{ Hash: 'u1', User: 'owner', Email: 'owner@example.com', TimeZone: '', Company: 'Acme', IsAccountOwner: '1', CreateForms: '1', CreateReports: '1', AdminAccess: '1', ApiKey: KEY }];
  const good = `Basic ${Buffer.from(`${KEY}:footastic`).toString('base64')}`;
  const handler = (req) => {
    if (req.headers.authorization !== good) return { status: 401, json: { HTTPCode: 401, Text: 'You must authenticate to get at the goodies.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { HTTPCode: 429, Text: 'Too many requests' } };
    if (req.path === '/api/v3/forms.json') return { json: { Forms: forms } };
    if (req.path === '/api/v3/reports.json') return { json: { Reports: reports } };
    if (req.path === '/api/v3/users.json') return { json: { Users: users } };
    const m = /^\/api\/v3\/forms\/([a-z0-9]+)\/(fields|entries)\.json$/.exec(req.path);
    if (!m || !fields[m[1]]) return { status: 404, json: { HTTPCode: 404, Text: 'Not found' } };
    if (m[2] === 'fields') return { json: { Fields: fields[m[1]] } };
    const start = Number(req.query.get('pageStart') || 0);
    const size = Math.min(Number(req.query.get('pageSize') || 25), 100);
    return { json: { Entries: entries[m[1]].slice(start, start + size) } };
  };
  return { key: KEY, handler, advance: () => entries.z2def.push({ EntryId: '6', Field1: 'new@example.com', DateCreated: t, CreatedBy: 'public', DateUpdated: '', UpdatedBy: null }) };
};

module.exports = { createWufooApi, ORIGIN };
