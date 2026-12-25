'use strict';
// Recorded Humaans API for the tests, written by hand in the shape of Humaans's
// API reference (docs.humaans.io/api); NOT captured from a real workspace.
// Every name in it is made up.
//
// Bearer token on https://app.humaans.io/api. Lists answer
// { total, limit, skip, data } and take $limit (at most 250) and $skip. Errors
// are { name, message, code }; one 429.

const ORIGIN = 'https://app.humaans.io';
const TOKEN = 'humaans_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createHumaansApi = () => {
  let calls = 0;
  const T0 = Date.now() - 300 * 24 * HOUR;
  const stamp = (k) => ({ createdAt: iso(T0 + k * HOUR), updatedAt: iso(T0 + k * HOUR) });
  const companies = [{ id: 'co1', name: 'Acme Ltd', domains: ['acme.example'], trialEndDate: null, status: 'active', ...stamp(0) }];
  const locations = [{ id: 'lo1', companyId: 'co1', label: 'London', city: 'London', countryCode: 'GB', timezone: 'Europe/London', ...stamp(0) }];
  const people = [];
  const roles = [];
  const addPerson = (k) => {
    people.push({ id: `pe${k}`, companyId: 'co1', firstName: `Alex ${k}`, middleName: null, lastName: 'Rivera', preferredName: null, email: `alex${k}@acme.example`, status: k % 20 ? 'active' : 'offboarded', locationId: 'lo1', employmentStartDate: day(T0 + k * 24 * HOUR), employmentEndDate: k % 20 ? null : day(T0 + 200 * 24 * HOUR), probationEndDate: null, workingDays: [{ day: 'monday' }], teams: [{ name: 'Ops' }], ...stamp(k) });
    roles.push({ id: `jr${k}`, personId: `pe${k}`, jobTitle: 'Analyst', department: k % 2 ? 'Ops' : 'Sales', managerId: k ? 'pe0' : null, effectiveDate: day(T0 + k * 24 * HOUR), endDate: null, ...stamp(k) });
  };
  for (let k = 0; k < 260; k += 1) addPerson(k);
  const away = Array.from({ length: 12 }, (_, k) => ({ id: `ta${k}`, personId: `pe${k}`, timeAwayTypeId: 'holiday', startDate: day(T0 + k * 24 * HOUR), startPeriod: 'full', endDate: day(T0 + (k + 2) * 24 * HOUR), endPeriod: 'half', days: 2.5, requestStatus: 'approved', note: null, ...stamp(k) }));
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { name: 'NotAuthenticated', message: 'Invalid access token', code: 401 } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { name: 'TooManyRequests', message: 'Too many requests', code: 429 } };
    if (req.path === '/api/me') return { json: people[0] };
    const all = { '/api/people': people, '/api/job-roles': roles, '/api/time-away': away, '/api/locations': locations, '/api/companies': companies }[req.path];
    if (!all) return { status: 404, json: { name: 'NotFound', message: 'Not found', code: 404 } };
    const limit = Math.min(Number(req.query.get('$limit') || 100), 250);
    const skip = Number(req.query.get('$skip') || 0);
    return { json: { total: all.length, limit, skip, data: all.slice(skip, skip + limit) } };
  };
  return { token: TOKEN, handler, advance: () => addPerson(260) };
};

module.exports = { createHumaansApi, ORIGIN };
