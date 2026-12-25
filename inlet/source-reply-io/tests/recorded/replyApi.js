'use strict';
// Recorded Reply.io v1 API for the tests, written by hand in the shape of
// Reply's API reference (apidocs.reply.io); NOT captured from a real account.
// Every name in it is made up.
//
// x-api-key header. Campaigns, email accounts and templates answer a plain
// list; people take page and limit and answer { people, total, page, limit,
// pagesCount, next, previous }. Errors are { error }; one 429 on the way.

const ORIGIN = 'https://api.reply.io';
const KEY = 'reply_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createReplyApi = () => {
  let calls = 0;
  const T0 = Date.now() - 90 * 24 * HOUR;
  const at = (k) => iso(T0 + k * HOUR);
  const accounts = [1, 2].map((k) => ({ id: 70 + k, emailAddress: `sender${k}@sales.example`, senderName: `Sender ${k}`, dailyLimit: 50 * k, isDefault: k === 1 }));
  const campaign = (k) => ({ id: 900 + k, name: `Sequence ${k}`, created: at(k), status: k % 3 === 0 ? 4 : 2, emailAccount: accounts[k % 2].emailAddress, ownerEmail: 'owner@sales.example', deliveriesCount: 40 + k, opensCount: 20 + k, repliesCount: k, bouncesCount: k % 2, optOutsCount: 0, outOfOfficeCount: 1, peopleCount: 30, peopleFinished: 10, peopleActive: 15, peoplePaused: 5 });
  const campaigns = Array.from({ length: 6 }, (_, k) => campaign(k));
  const person = (k) => ({ id: 5000 + k, email: `lead${k}@buyer.example`, firstName: 'Lead', lastName: String(k), company: `Buyer ${k % 20}`, title: k % 4 ? 'Manager' : 'Director', phone: null, linkedInProfile: null, city: 'Springfield', state: null, country: 'US', timeZone: 'America/Chicago', addingDate: at(10 + k), customFields: k % 5 ? [] : [{ key: 'Tier', value: 'A' }] });
  const people = Array.from({ length: 230 }, (_, k) => person(k));
  const templates = [1, 2, 3].map((k) => ({ id: 300 + k, name: `Template ${k}`, subject: `Hello {{FirstName}} ${k}`, body: `<p>Body ${k}</p>`, created: at(k) }));

  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { error: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    const p = req.path.replace('/v1', '');
    if (p === '/campaigns') return { json: campaigns };
    if (p === '/emailAccounts') return { json: accounts };
    if (p === '/templates') return { json: templates };
    if (p === '/people') {
      const page = Number(req.query.get('page') || 1);
      const limit = Number(req.query.get('limit') || 25);
      const pagesCount = Math.ceil(people.length / limit);
      const next = page < pagesCount ? `${ORIGIN}/v1/people?page=${page + 1}&limit=${limit}` : null;
      return { json: { people: people.slice((page - 1) * limit, page * limit), total: people.length, page, limit, pagesCount, next, previous: page > 1 ? 'x' : null } };
    }
    return { status: 404, json: { error: 'Not found' } };
  };

  return {
    key: KEY,
    handler,
    // A new sequence and a new person.
    advance: () => { campaigns.push(campaign(6)); people.push(person(230)); },
  };
};

module.exports = { createReplyApi, ORIGIN };
