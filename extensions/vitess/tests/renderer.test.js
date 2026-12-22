// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { descriptor: mainDescriptor } = require('../main.js').internals;

const load = () => {
  let factory = null;
  let defined = null;
  const window = {
    rosettaStudio: {
      define: (id, deps, fn) => {
        defined = { id, deps };
        factory = fn;
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), { window });

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
  };
  const Mui = new Proxy({}, { get: (_target, name) => String(name) });
  const Router = { useNavigate: () => () => {} };
  const mutation = () => ({ mutate: () => {}, isLoading: false });
  const studio = {
    ConnectionHeader: 'ConnectionHeader',
    useGetConnections: () => ({ data: [] }),
    useConnectionNameValidation: () => ({ validateName: () => ({ isValid: true }) }),
    useConfigureConnection: mutation,
    useUpdateConnection: mutation,
    useTestConnection: mutation,
  };
  return { defined, module: factory(React, Mui, Router, studio) };
};

const walk = (node, visit) => {
  if (!node || typeof node !== 'object') return;
  visit(node);
  (node.children || []).flat().forEach((child) => walk(child, visit));
};
const labels = (node) => {
  const out = [];
  walk(node, (n) => n.props && n.props.label && out.push(n.props.label));
  return out;
};
const texts = (node) => {
  const out = [];
  walk(node, (n) => (n.children || []).flat().forEach((c) => typeof c === 'string' && out.push(c)));
  return out;
};

const formOf = (module) => {
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  return Form;
};

test("defines rosetta-studio.vitess with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.vitess');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half, and the logo file as its icon', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.match(ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({ keyspace: 'commerce' }, 'dbname'), 'commerce');
  assert.equal(ui.envFieldValue({ keyspace: 'commerce' }, 'schema'), 'commerce');
  assert.equal(ui.envFieldValue({}, 'schema'), '');
});

test('the list line names the keyspace, the tablet type, OLAP and PlanetScale', () => {
  const { listDetails } = load().module.internals;
  assert.equal(listDetails({ host: 'localhost', port: 15306, keyspace: 'commerce' }), 'localhost:15306/commerce');
  assert.equal(listDetails({ host: 'h', keyspace: 'commerce', tabletType: 'replica', workload: 'olap' }), 'h:3306/commerce@replica (OLAP)');
  assert.equal(
    listDetails({ flavor: 'planetscale', host: 'aws.connect.psdb.cloud', port: 3306, keyspace: 'shop' }),
    'PlanetScale aws.connect.psdb.cloud:3306/shop',
  );
});

test('the Vitess form: server fields, keyspace picker, tablet type, workload, timeout, TLS and the topology button', () => {
  const Form = formOf(load().module);
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Server', 'Host', 'Port', 'User', 'Password', 'Keyspace', 'Tablet type', 'Workload', 'Query timeout (ms)', 'Use TLS'].forEach(
    (label) => assert.ok(labels(fresh).includes(label), label),
  );
  assert.ok(!labels(fresh).some((label) => /Trust the server/.test(label)));
  ['List keyspaces', 'Test Connection', 'Show keyspaces and shards', 'Vitess (self-managed vtgate)', 'PlanetScale'].forEach((text) =>
    assert.ok(texts(fresh).includes(text), text),
  );
  ['primary (reads and writes)', 'replica (reads, keyspace@replica)', 'OLAP (streamed, no row limit)'].forEach((text) =>
    assert.ok(texts(fresh).includes(text), text),
  );
  assert.ok(!texts(fresh).some((text) => /not been tested against a real PlanetScale/.test(text)));

  const tls = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'vitess', name: 'v', host: 'x', keyspace: 'k', ssl: true } } });
  assert.ok(labels(tls).some((label) => /Trust the server/.test(label)));
});

test('the PlanetScale form: TLS always on, its own help, and the untested note', () => {
  const Form = formOf(load().module);
  const form = Form({
    onCancel() {},
    connection: { id: '2', connection: { type: 'vitess', name: 'ps', flavor: 'planetscale', host: 'aws.connect.psdb.cloud', keyspace: 'shop' } },
  });
  assert.ok(!labels(form).includes('Use TLS'));
  assert.ok(texts(form).some((text) => /accepts TLS only/.test(text)));
  assert.ok(texts(form).some((text) => /not been tested against a real PlanetScale database/.test(text)));
  let help = '';
  walk(form, (n) => {
    if (n.props && n.props.label === 'Host') help = n.props.helperText;
  });
  assert.match(help, /aws\.connect\.psdb\.cloud/);
});

test('switching to PlanetScale fills its host, port and TLS; switching back restores a local vtgate', () => {
  const { withFlavor, emptyConnection } = load().module.internals;
  const planetscale = withFlavor(emptyConnection('x'), 'planetscale');
  assert.equal(planetscale.flavor, 'planetscale');
  assert.equal(planetscale.host, 'aws.connect.psdb.cloud');
  assert.equal(planetscale.port, 3306);
  assert.equal(planetscale.username, '');
  assert.equal(planetscale.ssl, true);
  // A host the user typed stays.
  assert.equal(withFlavor({ ...emptyConnection('x'), host: 'eu.connect.psdb.cloud' }, 'planetscale').host, 'eu.connect.psdb.cloud');
  const back = withFlavor(planetscale, 'vitess');
  assert.equal(back.host, 'localhost');
  assert.equal(back.ssl, false);
});

test('normalize: numbers, defaults, PlanetScale TLS; keyspace labels and topology rows', () => {
  const { normalize, keyspaceLabel, topologyRows } = load().module.internals;
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'm', host: ' h ', port: '', username: ' root ', keyspace: ' demo ', queryTimeoutMs: '1500', ssl: false, trustServerCertificate: true }))),
    {
      name: 'm', type: 'vitess', flavor: 'vitess', host: 'h', port: 3306, username: 'root', keyspace: 'demo',
      tabletType: 'primary', workload: 'oltp', queryTimeoutMs: 1500, ssl: false, trustServerCertificate: false,
    },
  );
  const ps = normalize({ flavor: 'planetscale', host: 'aws.connect.psdb.cloud', keyspace: 'shop', ssl: false, trustServerCertificate: true, tabletType: 'replica', workload: 'olap', queryTimeoutMs: 'x' });
  assert.equal(ps.ssl, true);
  assert.equal(ps.trustServerCertificate, false);
  assert.equal(ps.tabletType, 'replica');
  assert.equal(ps.workload, 'olap');
  assert.equal(ps.queryTimeoutMs, 0);

  assert.equal(keyspaceLabel({ name: 'demo', sharded: true, shards: ['-80', '80-'] }), 'demo (sharded: -80, 80-)');
  assert.equal(keyspaceLabel({ name: 'lookup', sharded: false }), 'lookup (unsharded)');
  assert.equal(keyspaceLabel('plain'), 'plain');
  const rows = topologyRows({
    keyspaces: [
      { name: 'demo', sharded: true, shards: ['-80', '80-'], tablets: [
        { shard: '-80', type: 'primary', state: 'SERVING' }, { shard: '-80', type: 'replica', state: 'SERVING' },
        { shard: '80-', type: 'primary', state: 'SERVING' }, { shard: '80-', type: 'rdonly', state: 'NOT_SERVING' },
      ] },
      { name: 'lookup', sharded: false, shards: ['0'], tablets: null },
    ],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [
    { keyspace: 'demo', sharded: 'yes', shard: '-80', tablets: '1 primary, 1 replica, 0 rdonly' },
    { keyspace: 'demo', sharded: 'yes', shard: '80-', tablets: '1 primary, 0 replica, 1 rdonly, 1 not serving' },
    { keyspace: 'lookup', sharded: 'no', shard: '0', tablets: 'not listed' },
  ]);
  assert.equal(topologyRows(null).length, 0);
});

test('saving puts the login and the keyspace where dbt reads them (Studio keystore)', async () => {
  const { storeLogin, emptyConnection } = load().module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  const local = { name: 'local', username: 'root', password: 'pw', keyspace: 'demo' };
  await storeLogin(secure, local);
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'root', 'db-password-local': 'pw', 'db-dbname-local': 'demo', 'db-schema-local': 'demo' });
  await storeLogin(secure, { ...local, password: '' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });

  const empty = emptyConnection('x');
  assert.equal(empty.name, 'x');
  assert.equal(empty.flavor, 'vitess');
  assert.equal(empty.port, 3306);
  assert.equal(empty.tabletType, 'primary');
  assert.equal(empty.workload, 'oltp');
});
