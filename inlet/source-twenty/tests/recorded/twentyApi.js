'use strict';
// Recorded Twenty REST API for the tests, written by hand in the shape of
// Twenty's API reference (twenty.com/developers); NOT captured from a real
// workspace. Every name in it is made up.
//
// Bearer API key, paths under /rest. Lists answer { data: { <object>: [...] },
// pageInfo: { hasNextPage, startCursor, endCursor }, totalCount } and take
// limit (60 here) and starting_after (a cursor). Errors are
// { statusCode, error, messages }; one 429.

const ORIGIN = 'https://api.twenty.com';
const AUTH = 'Bearer twenty_recorded_key';
const HOUR = 3600 * 1000;

const createTwentyApi = () => {
  let calls = 0;
  const T0 = Date.now() - 40 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const stamp = (k) => ({ position: k, createdAt: iso(T0 + k * HOUR), updatedAt: iso(T0 + k * HOUR), deletedAt: null });
  const companies = [];
  const add = (k) => companies.push({ id: `c0000000-0000-4000-8000-${String(k).padStart(12, '0')}`, name: `Company ${k}`, domainName: { primaryLinkUrl: `https://company${k}.example`, primaryLinkLabel: '', secondaryLinks: [] }, employees: 10 + k, linkedinLink: { primaryLinkUrl: k % 4 ? '' : `https://www.linkedin.com/company/c${k}`, primaryLinkLabel: '', secondaryLinks: [] }, annualRecurringRevenue: { amountMicros: k % 5 ? null : 120000000000, currencyCode: 'USD' }, idealCustomerProfile: k % 7 === 0, address: { addressCity: 'Lisbon', addressCountry: 'Portugal' }, accountOwnerId: null, ...stamp(k) });
  for (let k = 0; k < 130; k += 1) add(k);
  const people = Array.from({ length: 70 }, (_, k) => ({ id: `p-${k}`, name: { firstName: `Ana${k}`, lastName: 'Silva' }, emails: { primaryEmail: `ana${k}@company${k}.example`, additionalEmails: null }, phones: { primaryPhoneNumber: '912345678', primaryPhoneCountryCode: 'PT', primaryPhoneCallingCode: '+351', additionalPhones: null }, jobTitle: 'Buyer', city: 'Porto', companyId: companies[k].id, ...stamp(k) }));
  const opportunities = [{ id: 'o-1', name: 'Annual plan', amount: { amountMicros: 25000000000, currencyCode: 'EUR' }, closeDate: iso(T0 + 50 * 24 * HOUR), stage: 'PROPOSAL', companyId: companies[0].id, pointOfContactId: 'p-0', ...stamp(1) }];
  const tasks = [{ id: 't-1', title: 'Call back', bodyV2: { blocknote: '[]', markdown: 'Ask about **pricing**' }, status: 'TODO', dueAt: iso(T0 + 41 * 24 * HOUR), assigneeId: null, ...stamp(2) }];
  const notes = [{ id: 'n-1', title: 'Kickoff', bodyV2: { blocknote: '[]', markdown: 'Met the team' }, ...stamp(3) }];
  const tables = { companies, people, opportunities, tasks, notes };
  const cursor = (i) => Buffer.from(JSON.stringify({ i })).toString('base64');
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { statusCode: 401, error: 'UNAUTHENTICATED', messages: ['Token invalid.'] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { statusCode: 429, error: 'Too Many Requests', messages: ['Rate limit reached'] } };
    const object = req.path.replace(/^\/rest\//, '');
    const rows = tables[object];
    if (!rows) return { status: 404, json: { statusCode: 404, error: 'Not Found', messages: [`Object ${object} not found`] } };
    const limit = Math.min(Number(req.query.get('limit') || 60), 200);
    const after = req.query.get('starting_after');
    const from = after ? JSON.parse(Buffer.from(after, 'base64').toString()).i + 1 : 0;
    const data = rows.slice(from, from + limit);
    const last = from + data.length - 1;
    return { json: { data: { [object]: data }, pageInfo: { hasNextPage: last + 1 < rows.length, startCursor: data.length ? cursor(from) : null, endCursor: data.length ? cursor(last) : null }, totalCount: rows.length } };
  };
  return { handler, advance: () => add(130) };
};

module.exports = { createTwentyApi, ORIGIN };
