'use strict';
// Recorded Moosend API v3 for the tests, written by hand in the shape of
// Moosend's API reference (docs.moosend.com); NOT captured from a real
// account. Every name in it is made up.
//
// apikey as a query parameter. Answers are { Code, Error, Context }, with the
// page in the path for lists and campaigns and in Page/PageSize for members,
// and Context.Paging { CurrentPage, TotalPageCount }. Times are written
// "/Date(1700000000000+0000)/". A wrong key answers 200 with Code 102; one
// 429 on the way.

const ORIGIN = 'https://api.moosend.com';
const KEY = 'moosend-recorded-key';
const HOUR = 3600000;
const ms = (t) => `/Date(${t}+0000)/`;

const createMoosendApi = () => {
  let calls = 0;
  const T0 = Date.UTC(2026, 5, 1);
  const lists = [0, 1, 2].map((k) => ({ ID: `list-${k}`, Name: `List ${k}`, ActiveMemberCount: [130, 20, 0][k], BouncedMemberCount: 1, RemovedMemberCount: 0, UnsubscribedMemberCount: 2, Status: 0, CustomFieldsDefinition: [{ ID: 'cf1', Name: 'City', Type: 0 }], CreatedBy: '203.0.113.5', CreatedOn: ms(T0 + k * HOUR), UpdatedBy: '203.0.113.5', UpdatedOn: ms(T0 + k * 2 * HOUR) }));
  const member = (l, k) => ({ ID: `m-${l}-${k}`, Name: `Reader ${k}`, Email: `r${k}@mail.example`, Mobile: null, CreatedOn: ms(T0 + k * HOUR), UpdatedOn: ms(T0 + k * HOUR + 60000), UnsubscribedOn: null, UnsubscribedFromID: null, SubscribeType: 1, SubscribeMethod: 0, CustomFields: [{ CustomFieldID: 'cf1', Name: 'City', Value: 'Skopje' }], Tags: [], RemovedOn: null });
  const members = { 'list-0': Array.from({ length: 130 }, (_, k) => member(0, k)), 'list-1': Array.from({ length: 20 }, (_, k) => member(1, k)), 'list-2': [] };
  const campaigns = Array.from({ length: 4 }, (_, k) => ({ ID: `camp-${k}`, Name: `Campaign ${k}`, Subject: `Hello ${k}`, SiteName: 'Shop', ConfirmationTo: 'owner@shop.example', CreatedOn: ms(T0 + k * 24 * HOUR), ABHoldOutPercentage: null, ABWinnerSelectionType: null, Status: 2, DeliveredOn: k === 3 ? null : ms(T0 + k * 24 * HOUR + HOUR), ScheduledFor: null, ScheduledForTimezone: null, MailingLists: [{ MailingListID: 'list-0' }], TotalSent: 130, TotalOpens: 60, UniqueOpens: 50, TotalBounces: 1, TotalForwards: 0, UniqueForwards: 0, TotalLinkClicks: 9, UniqueLinkClicks: 7, RecipientsCount: 130, IsTransactional: false, TotalComplaints: 0, TotalUnsubscribes: 1, CampaignSource: 'NotSpecified' }));

  const ok = (key, rows, p, size) => ({ json: { Code: 0, Error: null, Context: { Paging: { PageSize: size, CurrentPage: p, TotalResults: rows.length, TotalPageCount: Math.max(1, Math.ceil(rows.length / size)), SortExpression: null, SortIsAscending: false }, [key]: rows.slice((p - 1) * size, p * size) } } });
  const handler = (req) => {
    if (req.query.get('apikey') !== KEY) return { json: { Code: 102, Error: 'API key is invalid or does not exist', Context: null } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { Code: 429, Error: 'Too many requests', Context: null } };
    let m = req.path.match(/^\/v3\/lists\/(\d+)\/(\d+)\.json$/);
    if (m) return ok('MailingLists', lists, Number(m[1]), Number(m[2]));
    m = req.path.match(/^\/v3\/campaigns\/(\d+)\/(\d+)\.json$/);
    if (m) return ok('Campaigns', campaigns, Number(m[1]), Number(m[2]));
    m = req.path.match(/^\/v3\/lists\/([^/]+)\/subscribers\/Subscribed\.json$/);
    if (m && members[m[1]]) return ok('Subscribers', members[m[1]], Number(req.query.get('Page') || 1), Number(req.query.get('PageSize') || 500));
    return { status: 404, json: { Code: 404, Error: 'Not found', Context: null } };
  };

  return { key: KEY, handler, advance: () => { members['list-1'].push(member(1, 20)); } };
};

module.exports = { createMoosendApi, ORIGIN };
