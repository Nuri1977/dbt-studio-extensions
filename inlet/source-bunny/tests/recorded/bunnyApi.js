'use strict';
// Recorded bunny.net core API for the tests, written by hand in the shape of
// bunny.net's API reference (docs.bunny.net/reference); NOT captured from a
// real account. Every name in it is made up.
//
// The account key goes in the AccessKey header. Lists answer { Items,
// CurrentPage, TotalItems, HasMoreItems } and take page (from 1) and perPage.
// Records hold passwords and keys, which the source leaves out. Errors are
// { ErrorKey, Field, Message }; one 429.

const ORIGIN = 'https://api.bunny.net';
const KEY = 'bunny_recorded_key';
const DAY = 24 * 3600 * 1000;

const createBunnyApi = () => {
  let calls = 0;
  const T0 = Date.now() - 200 * DAY;
  const at = (t) => new Date(t).toISOString().slice(0, 19);
  const pulls = [];
  const add = (k) => pulls.push({ Id: 1000 + k, Name: `site-${k}`, OriginUrl: `https://origin${k}.example.com`, Enabled: true, Suspended: k === 3, Type: k % 2, StorageZoneId: k % 4 ? 0 : 200, Hostnames: [{ Id: 5000 + k, Value: `site-${k}.b-cdn.net`, ForceSSL: false, IsSystemHostname: true }], MonthlyBandwidthLimit: 0, MonthlyBandwidthUsed: 1000000 * k, MonthlyCharges: 0.01 * k, EnableGeoZoneUS: true, EnableGeoZoneEU: true, EnableGeoZoneASIA: k % 2 === 0, CacheControlMaxAgeOverride: -1, ZoneSecurityEnabled: false, ZoneSecurityKey: 'secret-token-key' });
  for (let k = 0; k < 205; k += 1) add(k);
  const storage = [{ Id: 200, Name: 'assets', Password: 'storage-password', ReadOnlyPassword: 'ro-password', Region: 'DE', ReplicationRegions: ['NY', 'SG'], StorageUsed: 52428800, FilesStored: 1200, ZoneTier: 0, Deleted: false, DateModified: at(T0) }];
  const libs = [{ Id: 300, Name: 'Courses', VideoCount: 48, TrafficUsage: 9000000, StorageUsage: 700000000, PullZoneId: 1000, StorageZoneId: 200, ReplicationRegions: [], EnabledResolutions: '360p,720p,1080p', DateCreated: at(T0), ApiKey: 'library-api-key', ReadOnlyApiKey: 'library-ro-key' }];
  const dns = [{ Id: 400, Domain: 'example.com', Records: [{ Id: 1, Type: 0, Ttl: 300, Value: '192.0.2.1', Name: '' }], NameserversDetected: true, CustomNameserversEnabled: false, DateCreated: at(T0), DateModified: at(T0 + DAY) }];
  const page = (rows, q) => {
    const per = Number(q.get('perPage') || 1000);
    const p = Number(q.get('page') || 1);
    return { json: { Items: rows.slice((p - 1) * per, p * per), CurrentPage: p, TotalItems: rows.length, HasMoreItems: p * per < rows.length } };
  };
  const handler = (req) => {
    if (req.headers.accesskey !== KEY) return { status: 401, json: { ErrorKey: 'unauthorized', Field: null, Message: 'Authorization has been denied for this request.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { ErrorKey: 'rate_limit', Field: null, Message: 'Too many requests' } };
    if (req.path === '/pullzone') return page(pulls, req.query);
    if (req.path === '/storagezone') return page(storage, req.query);
    if (req.path === '/videolibrary') return page(libs, req.query);
    if (req.path === '/dnszone') return page(dns, req.query);
    return { status: 404, json: { ErrorKey: 'not_found', Field: null, Message: 'Not found' } };
  };
  return { handler, advance: () => add(205) };
};

module.exports = { createBunnyApi, ORIGIN };
