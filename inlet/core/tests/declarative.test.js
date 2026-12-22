'use strict';
// The connector engine, against a local API that pages in every way the
// config format knows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createConfigSource, validateDefinition, loadConfigSource } = require('../lib/declarative');
const { defaultConfiguredCatalog } = require('../lib/protocol');
const { startApi, redirect } = require('./support/apiServer');
const { fakeApi } = require('./support/studio');
const core = require('../main');

// 23 items, changed one hour apart from 2025-01-01.
const ITEMS = Array.from({ length: 23 }, (_, i) => ({ id: i + 1, name: `Item ${i + 1}`, updated: new Date(Date.UTC(2025, 0, 1, i)).toISOString(), owner: { id: 100 + (i % 3) }, tags: ['x'] }));

const base = (over = {}) => ({
  inlet: 1,
  type: 'source-acme',
  displayName: 'Acme',
  spec: { type: 'object', properties: { token: { type: 'string', secret: true } } },
  requester: { base: 'https://api.acme.test', auth: { type: 'bearer', token: '{{ config.token }}' } },
  streams: [],
  ...over,
});
const COLS = { id: 'integer', name: 'string', updated: 'timestamp', owner_id: { type: 'integer', from: 'owner.id' } };

let api;
let handler = () => null;
test.before(async () => {
  api = await startApi((req) => handler(req));
  redirect({ 'https://api.acme.test': api, 'https://auth.acme.test': api });
});
test.after(async () => {
  await api.close();
  delete process.env.INLET_HTTP_REDIRECT;
});

// Reads every stream; returns { rows: { stream: [...] }, state }.
const readAll = async (source, config, state = {}, pick) => {
  const catalog = defaultConfiguredCatalog(await source.discover(config));
  if (pick) catalog.streams.forEach(pick);
  const rows = {};
  let newState = { ...state };
  for await (const m of source.read(config, catalog, state)) {
    if (m.type === 'RECORD') (rows[m.record.stream] ||= []).push(m.record.data);
    if (m.type === 'STATE' && m.state.stream) newState = { ...newState, [m.state.stream.streamDescriptor.name]: m.state.stream.streamState };
    if (m.type === 'TRACE' && m.trace.error) throw new Error(m.trace.error.message);
  }
  return { rows, state: newState };
};

test('validate: a good config has no problems, and mistakes are named', () => {
  const good = base({ streams: [{ name: 'items', request: { path: '/items' }, records: 'data', columns: COLS, primaryKey: 'id' }] });
  assert.deepEqual(validateDefinition(good), []);
  const bad = base({
    colour: 'red',
    streams: [
      { name: 'items', request: { path: '/items' }, records: 'data', columns: COLS, pagnate: { type: 'offset' } },
      { name: 'Items 2', request: {}, columns: { id: 'int' }, primaryKey: 'key', incremental: { cursor: 'nope' }, paginate: { type: 'cursor' } },
      { name: 'x', use: 'missing', read: 'notAHook', columns: { id: 'integer' } },
      { name: 'y', request: { path: '/y?{{ (oops }}' }, records: 'data', columns: { id: 'integer' }, slices: { type: 'parent', stream: 'zzz' } },
    ],
  });
  const problems = validateDefinition(bad);
  const expect = [
    /connector: unknown key "colour"/,
    /stream items: unknown key "pagnate"/,
    /stream Items 2: "name" must be lowercase/,
    /stream Items 2: the request needs "path" or "url"/,
    /stream Items 2: "records" .* is missing/,
    /stream Items 2: column id has type "int"/,
    /stream Items 2: the primary key key is not a column/,
    /stream Items 2: the cursor nope is not a column/,
    /stream Items 2: paginate.type must be one of/,
    /stream x: "use" names the template "missing"/,
    /stream x: "read" names the hook "notAHook"/,
    /stream y: slices.stream "zzz" is not a stream/,
    /streams\[3\]\.request\.path: expected "\)"/,
  ];
  for (const pattern of expect) assert.ok(problems.some((p) => pattern.test(p)), `${pattern} in\n${problems.join('\n')}`);
  assert.throws(() => createConfigSource(bad), /has problems:\n- connector: unknown key "colour"/);
});

test('offset paging, bearer token, columns from paths, key columns not null', async () => {
  handler = (req) => {
    if (req.headers.authorization !== 'Bearer t1') return { status: 401, json: { message: 'no' } };
    const offset = Number(req.query.get('offset') || 0);
    const limit = Number(req.query.get('limit'));
    return { json: { data: ITEMS.slice(offset, offset + limit) } };
  };
  const source = createConfigSource(base({
    streams: [{ name: 'items', request: { path: '/items', query: { limit: 10, offset: '{{ page.offset }}' } }, records: 'data', columns: COLS, primaryKey: 'id', paginate: { type: 'offset', size: 10 } }],
  }));
  const { rows } = await readAll(source, { token: 't1' });
  assert.equal(rows.items.length, 23);
  assert.deepEqual(rows.items[4], { id: 5, name: 'Item 5', updated: '2025-01-01T04:00:00.000Z', owner_id: 101 });
  assert.deepEqual(api.requests.slice(-3).map((r) => r.query.get('offset')), ['0', '10', '20']);
  const catalog = await source.discover({ token: 't1' });
  assert.deepEqual(catalog.streams[0].jsonSchema.properties.id, { type: 'integer' });
  assert.deepEqual(catalog.streams[0].supportedSyncModes, ['full_refresh']);
});

test('page numbers with basic auth; link headers with a key in the query', async () => {
  handler = (req) => {
    if (req.path === '/pages') {
      const pageNo = Number(req.query.get('page'));
      return { json: { results: ITEMS.slice((pageNo - 1) * 8, pageNo * 8), auth: req.headers.authorization } };
    }
    if (req.path === '/linked') {
      if (req.query.get('api_key') !== 'k') return { status: 403, json: { message: 'key' } };
      const at = Number(req.query.get('at') || 0);
      const next = at + 5 < ITEMS.length ? `<https://api.acme.test/linked?at=${at + 5}>; rel="next", <https://api.acme.test/linked?at=0>; rel="first"` : '<https://api.acme.test/linked?at=0>; rel="first"';
      return { json: ITEMS.slice(at, at + 5), headers: { link: next } };
    }
    return null;
  };
  const source = createConfigSource(base({
    requester: { base: 'https://api.acme.test', auth: { type: 'basic', username: '{{ config.user }}', password: '{{ config.token }}' } },
    streams: [{ name: 'paged', request: { path: '/pages', query: { page: '{{ page.number }}', per_page: 8 } }, records: 'results', columns: COLS, paginate: { type: 'page_number', size: 8 } }],
  }));
  const before = api.requests.length;
  const { rows } = await readAll(source, { user: 'u', token: 'p' });
  assert.equal(rows.paged.length, 23);
  assert.equal(api.requests[before].headers.authorization, `Basic ${Buffer.from('u:p').toString('base64')}`);
  assert.equal(api.requests.length - before, 3, 'the third page is short, so it is the last');

  const keyed = createConfigSource(base({
    requester: { base: 'https://api.acme.test', auth: { type: 'query', name: 'api_key', value: '{{ config.token }}' } },
    streams: [{ name: 'linked', request: { path: '/linked' }, records: '', columns: COLS, paginate: { type: 'link_header' } }],
  }));
  const linked = await readAll(keyed, { token: 'k' });
  assert.equal(linked.rows.linked.length, 23);
  assert.ok(api.requests.slice(-5).every((r) => r.query.get('api_key') === 'k'), 'the key goes on the next links too');
});

test('a search sent as a POST body with a token; incremental with filter, lookback and floor', async () => {
  const seen = [];
  handler = (req) => {
    if (req.path !== '/search') return null;
    seen.push(req.body);
    const since = req.body.filter.since;
    const matching = ITEMS.filter((it) => !since || Date.parse(it.updated) >= Date.parse(since));
    const after = Number(req.body.after || 0);
    const pageItems = matching.slice(after, after + 6);
    return { json: { results: pageItems, paging: after + 6 < matching.length ? { next: { after: String(after + 6) } } : {} } };
  };
  const def = base({
    streams: [{
      name: 'items',
      request: { method: 'POST', path: '/search', json: { filter: { since: '{{ start }}' }, after: '{{ page.token }}', limit: 6 } },
      records: 'results',
      columns: COLS,
      primaryKey: 'id',
      incremental: { cursor: 'updated', start: '{{ config.start_date }}', floor: '{{ config.start_date }}', lookback: '{{ config.lookback }}', filter: true },
      paginate: { type: 'token', token: '{{ response.paging.next.after }}' },
    }],
  });
  const source = createConfigSource(def);
  const config = { token: 't', start_date: '2025-01-01T05:00:00Z', lookback: '2h' };
  const first = await readAll(source, config);
  assert.equal(first.rows.items.length, 18, 'from the start date');
  assert.deepEqual(first.state, { items: { updated: '2025-01-01T22:00:00.000Z' } });
  assert.equal(seen[0].after, null);
  assert.equal(seen[1].after, '6');
  // Second sync: from the saved cursor less two hours.
  const second = await readAll(source, config, first.state);
  assert.equal(seen[seen.length - 1].filter.since, '2025-01-01T20:00:00.000Z');
  assert.deepEqual(second.rows.items.map((r) => r.id), [21, 22, 23]);
  // The floor: a lookback never goes before the start date.
  const floored = await readAll(source, { ...config, lookback: '30d' }, first.state);
  assert.equal(seen[seen.length - 1].filter.since, '2025-01-01T05:00:00Z');
  assert.equal(floored.rows.items.length, 18, JSON.stringify(floored.rows.items.map((r) => r.id)));
  // The filter drops what the API sends from before the start.
  handler = () => ({ json: { results: ITEMS } });
  const filtered = await readAll(source, { ...config, lookback: '0s' }, first.state);
  assert.deepEqual(filtered.rows.items.map((r) => r.id), [23]);
});

test('next links relative to the API, stop condition, dedupe of overlapping pages', async () => {
  handler = (req) => {
    if (req.path !== '/export') return null;
    const from = Number(req.query.get('from') || 0);
    // Pages of 10 that overlap by one record.
    const pageItems = ITEMS.slice(from, from + 10);
    const done = from + 10 >= ITEMS.length;
    return { json: { items: pageItems, next: done ? null : `/export?from=${from + 9}`, done } };
  };
  const source = createConfigSource(base({
    streams: [{ name: 'items', request: { path: '/export', query: { from: 0 } }, records: 'items', columns: COLS, primaryKey: 'id', dedupe: true, paginate: { type: 'next_url', url: '{{ response.next }}', stop: '{{ response.done }}' } }],
  }));
  const { rows } = await readAll(source, { token: 't' });
  assert.deepEqual(rows.items.map((r) => r.id), ITEMS.map((i) => i.id));
  assert.deepEqual(api.requests.slice(-3).map((r) => r.query.get('from')), ['0', '9', '18']);
});

test('slices: a list from the config, child streams of a parent, windows of time', async () => {
  handler = (req) => {
    if (req.path === '/owners') return { json: { data: [{ id: 100 }, { id: 101 }, { id: 102 }] } };
    const m = /^\/owners\/(\d+)\/items$/.exec(req.path);
    if (m) return { json: { data: ITEMS.filter((it) => it.owner.id === Number(m[1])) } };
    if (req.path === '/by-region') return { json: { data: [{ id: 1, name: req.query.get('region') }] } };
    if (req.path === '/window') {
      const from = Number(req.query.get('from'));
      const to = Number(req.query.get('to'));
      return { json: { data: ITEMS.filter((it) => Date.parse(it.updated) / 1000 >= from && Date.parse(it.updated) / 1000 < to) } };
    }
    return null;
  };
  const source = createConfigSource(base({
    streams: [
      { name: 'owners', request: { path: '/owners' }, records: 'data', columns: { id: 'integer' }, primaryKey: 'id' },
      { name: 'owner_items', request: { path: '/owners/{{ slice.parent.id }}/items' }, records: 'data', columns: { ...COLS, owner: { type: 'integer', value: '{{ slice.parent.id }}' } }, slices: { type: 'parent', stream: 'owners', where: '{{ record.id != 102 }}' } },
      { name: 'regional', request: { path: '/by-region', query: { region: '{{ slice.value }}' } }, records: 'data', columns: { id: 'integer', name: 'string' }, slices: { type: 'list', values: '{{ config.regions | split(",") }}' } },
      {
        name: 'windowed',
        request: { path: '/window', query: { from: '{{ slice.start | unix }}', to: '{{ slice.end | unix }}' } },
        records: 'data',
        columns: COLS,
        primaryKey: 'id',
        incremental: { cursor: 'updated', start: '2025-01-01' },
        slices: { type: 'time_windows', step: '6h', to: '2025-01-02T00:00:00Z' },
      },
    ],
  }));
  const { rows, state } = await readAll(source, { token: 't', regions: 'eu, us' });
  assert.equal(rows.owner_items.length, 16, 'owners 100 and 101 only');
  assert.ok(rows.owner_items.every((r) => r.owner === r.owner_id));
  assert.deepEqual(rows.regional.map((r) => r.name), ['eu', 'us']);
  assert.equal(rows.windowed.length, 23);
  assert.equal(api.requests.filter((r) => r.path === '/window').length, 4);
  assert.equal(state.windowed.updated, '2025-01-01T22:00:00.000Z');
});

test('sign-in: an OAuth refresh token renewed after a 401, and client credentials', async () => {
  let issued = 0;
  let current = null;
  handler = (req) => {
    if (req.path === '/oauth/token') {
      if (req.body.grant_type === 'refresh_token') {
        if (req.body.refresh_token !== 'r1') return { status: 400, json: { error: 'invalid_grant' } };
        issued += 1;
        current = `a${issued}`;
        return { json: { access_token: current, expires_in: 3600 } };
      }
      if (req.body.grant_type === 'client_credentials') {
        const basic = req.headers.authorization === `Basic ${Buffer.from('id:sec').toString('base64')}`;
        return basic && req.body.scope === 'read' ? { json: { access_token: 'cc1', expires_in: 3600 } } : { status: 401, json: { error: 'invalid_client' } };
      }
    }
    if (req.path === '/me') {
      if (req.headers.authorization === 'Bearer cc1') return { json: { name: 'Robot' } };
      // The first token is turned down once, as if it ran out.
      if (req.headers.authorization !== `Bearer ${current}` || current === 'a1') return { status: 401, json: { message: 'expired' } };
      return { json: { name: 'Ana' } };
    }
    return null;
  };
  const oauth = createConfigSource(base({
    requester: { base: 'https://api.acme.test', auth: { type: 'oauth_refresh', tokenUrl: 'https://auth.acme.test/oauth/token', clientId: 'id', clientSecret: 'sec', refreshToken: '{{ config.refresh }}' } },
    check: { request: { path: '/me' }, success: 'Signed in as {{ response.name }}' },
    streams: [{ name: 'me', request: { path: '/me' }, records: '', columns: { name: 'string' } }],
  }));
  assert.deepEqual((await oauth.check({ refresh: 'r1' })).connectionStatus, { status: 'SUCCEEDED', message: 'Signed in as Ana' });
  assert.equal(issued, 2, 'a new token after the 401');
  const refused = await oauth.check({ refresh: 'nope' });
  assert.match(refused.connectionStatus.message, /The sign-in was refused: invalid_grant/);

  const cc = createConfigSource(base({
    requester: { base: 'https://api.acme.test', auth: { type: 'client_credentials', tokenUrl: 'https://auth.acme.test/oauth/token', clientId: 'id', clientSecret: 'sec', scope: 'read', sendAs: 'basic' } },
    streams: [{ name: 'me', request: { path: '/me' }, records: '', columns: { name: 'string' } }],
  }));
  assert.equal((await readAll(cc, {})).rows.me[0].name, 'Robot');
  assert.equal((await cc.check({})).connectionStatus.message, 'Acme answered.', 'without a check, the first stream is asked');
});

test('check: error answers, failed conditions and config assertions', async () => {
  handler = (req) => {
    if (req.headers.authorization === 'Bearer bad') return { status: 401, json: { error: { message: 'Token revoked' } } };
    return { json: { user: { role: req.headers.authorization === 'Bearer viewer' ? 'viewer' : 'admin', name: 'Ana' } } };
  };
  const source = createConfigSource(base({
    vars: { region: '{{ config.region | lower }}' },
    assert: [{ when: "{{ not (vars.region in ['eu', 'us']) }}", message: 'Pick eu or us, not {{ config.region }}.' }],
    check: {
      request: { path: '/me' },
      errors: [{ status: [401, 403], message: 'Acme refused the token: {{ error }}' }],
      fail: [{ when: "{{ response.user.role != 'admin' }}", message: '{{ response.user.name }} is a {{ response.user.role }}; an admin is needed.' }],
      success: 'Signed in as {{ response.user.name }} in {{ vars.region }}',
    },
    streams: [{ name: 'me', request: { path: '/me' }, records: 'user', columns: { name: 'string' } }],
  }));
  const status = async (config) => (await source.check(config)).connectionStatus;
  assert.deepEqual(await status({ token: 't', region: 'EU' }), { status: 'SUCCEEDED', message: 'Signed in as Ana in eu' });
  assert.equal((await status({ token: 'bad', region: 'eu' })).message, 'Acme refused the token: Token revoked');
  assert.equal((await status({ token: 'viewer', region: 'eu' })).message, 'Ana is a viewer; an admin is needed.');
  assert.equal((await status({ token: 't', region: 'mars' })).message, 'Pick eu or us, not mars.');
  await assert.rejects(source.discover({ token: 't', region: 'mars' }), (e) => e.failureType === 'config_error');
});

test('retries an answer the config names as a rate limit; stops a page token that repeats', async () => {
  let calls = 0;
  handler = (req) => {
    if (req.path === '/limited') {
      calls += 1;
      return calls < 2 ? { status: 400, json: { error: { code: 17 } } } : { json: { data: [{ id: 1 }] } };
    }
    if (req.path === '/stuck') return { json: { data: [{ id: 1 }], next: 'same' } };
    return null;
  };
  const source = createConfigSource(base({
    requester: { base: 'https://api.acme.test', auth: { type: 'none' }, retry: { when: '{{ status == 400 and response.error.code == 17 }}', max: 2 } },
    streams: [
      { name: 'limited', request: { path: '/limited' }, records: 'data', columns: { id: 'integer' } },
      { name: 'stuck', request: { path: '/stuck', query: { t: '{{ page.token }}' } }, records: 'data', columns: { id: 'integer' }, paginate: { type: 'token', token: '{{ response.next }}' } },
    ],
  }));
  const catalog = defaultConfiguredCatalog(await source.discover({}));
  const errors = [];
  const rows = [];
  await assert.rejects(async () => {
    for await (const m of source.read({}, catalog, {})) {
      if (m.type === 'RECORD') rows.push(m.record);
      if (m.type === 'TRACE' && m.trace.error) errors.push(m.trace.error.message);
    }
  }, /1 stream failed: stuck/);
  assert.equal(calls, 2);
  assert.equal(rows.filter((r) => r.stream === 'limited').length, 1);
  assert.match(errors[0], /page token did not change/);
});

test('hooks: a function in a template, a custom sign-in, a records hook, a stream that reads itself, streams found at run time', async () => {
  handler = (req) => {
    if (req.headers['x-signature'] !== 'signed:/things') return { status: 401, json: { message: 'unsigned' } };
    return { json: { blob: 'a=1;b=2;c=3' } };
  };
  const hooks = {
    double: (n) => n * 2,
    sign: async (scope) => ({ headers: { 'x-signature': `signed:${scope.config.path}` } }),
    parseBlob: (body) => body.blob.split(';').map((p) => ({ key: p.split('=')[0], value: Number(p.split('=')[1]) })),
    async *countdown({ config }) {
      for (let i = config.from; i > 0; i -= 1) yield { n: i };
    },
    discoverMore: async () => [{ name: 'extra_things', request: { path: '/things' }, records: { hook: 'parseBlob' }, columns: { key: 'string' } }],
  };
  const source = createConfigSource(base({
    requester: { base: 'https://api.acme.test', auth: { type: 'hook', name: 'sign' } },
    dynamicStreams: 'discoverMore',
    streams: [
      { name: 'things', request: { path: '{{ config.path }}' }, records: { hook: 'parseBlob' }, columns: { key: 'string', value: 'integer', twice: { type: 'integer', value: '{{ double(record.value) }}' } } },
      { name: 'countdown', read: 'countdown', columns: { n: 'integer' } },
    ],
  }), { hooks });
  const { rows } = await readAll(source, { path: '/things', from: 3 });
  assert.deepEqual(rows.things, [{ key: 'a', value: 1, twice: 2 }, { key: 'b', value: 2, twice: 4 }, { key: 'c', value: 3, twice: 6 }]);
  assert.deepEqual(rows.countdown.map((r) => r.n), [3, 2, 1]);
  assert.deepEqual(rows.extra_things.map((r) => r.key), ['a', 'b', 'c']);
  assert.throws(() => createConfigSource(base({ streams: [{ name: 'x', read: 'gone', columns: { n: 'integer' } }] }), { hooks }), /"read" names the hook "gone"/);
});

test('core: a config file registers like any source, with its icon, form and streams', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inlet-config-'));
  fs.writeFileSync(path.join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(path.join(dir, 'connector.json'), JSON.stringify(base({
    icon: 'icon.svg',
    documentationUrl: 'https://example.com/acme',
    streams: [{ name: 'items', request: { path: '/items' }, records: 'data', columns: COLS, primaryKey: 'id', incremental: { cursor: 'updated' } }],
  })));
  fs.writeFileSync(path.join(dir, 'hooks.js'), 'module.exports = { up: (s) => String(s).toUpperCase() };');
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  assert.equal(inlet.configFormat, 1);
  const registration = inlet.registerConfigSource(path.join(dir, 'connector.json'));
  const listed = inlet.listConnectors().find((c) => c.type === 'source-acme');
  assert.equal(listed.icon, `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`);
  assert.equal(listed.spec.connectionSpecification.properties.token.secret, true);
  assert.equal(listed.documentationUrl, 'https://example.com/acme');
  assert.equal(listed.spec.supportsIncremental, true);
  const catalog = await coreApi.invoke('inlet:discover', 'source-acme', { token: 't' });
  assert.deepEqual(catalog.streams[0].defaultCursorField, ['updated']);
  assert.equal(loadConfigSource(path.join(dir, 'connector.json')).type, 'source-acme', 'hooks.js beside the config is loaded');
  assert.throws(() => inlet.registerConfigSource(base({ type: 'acme' })), /"type" must look like source-name/);
  registration.dispose();
  assert.equal(inlet.listConnectors().some((c) => c.type === 'source-acme'), false);
  coreApi.dispose();
});
