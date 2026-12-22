// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const mainInternals = require('../main.js').internals;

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
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), { window, URL });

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
  if (node.props && node.props.control) walk(node.props.control, visit);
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

const DIRECT = 'ep-cool-darkness-123456.us-east-2.aws.neon.tech';
const POOLED = 'ep-cool-darkness-123456-pooler.us-east-2.aws.neon.tech';

test("defines rosetta-studio.neon with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.neon');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainInternals.descriptor)));
  const { ui } = registered[0];
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ host: DIRECT, database: 'shop' }), `${DIRECT}/shop`);
  assert.equal(ui.listDetails({ host: POOLED, pooled: true }), `${POOLED} (pooled)/neondb`);
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({}, 'dbname'), 'neondb');
  assert.equal(ui.envFieldValue({ schema: 'marts' }, 'schema'), 'marts');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form: connection string, pooled switch, TLS, wake-up timeout, schema and Neon API pickers', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  [
    'Connection Name', 'Connection string', 'Host', 'Port', 'Database', 'User', 'Password',
    'Pooled connection (-pooler endpoint)', 'SSL mode', 'Connect timeout (seconds)', 'Schema',
    'Neon API key', 'Project id', 'Branch id',
  ].forEach((label) => assert.ok(labels(fresh).includes(label), label));
  ['Fill in', 'List schemas', 'List projects', 'List branches', 'List databases', 'Test Connection'].forEach((text) =>
    assert.ok(texts(fresh).includes(text), text),
  );
  // The pooled caveats show only when pooled is on.
  assert.ok(!texts(fresh).some((t) => /transaction mode/.test(t)));
  const pooled = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'neon', name: 'p', host: POOLED, pooled: true } } });
  assert.ok(texts(pooled).some((t) => /transaction mode/.test(t) && /dbt always uses the direct host/.test(t)));
  // A Neon host never offers disable.
  const ssl = [];
  walk(pooled, (node) => node.props && node.props.label === 'SSL mode' && ssl.push(node));
  const values = [];
  walk(ssl[0], (node) => node.type === 'MenuItem' && values.push(node.props.value));
  assert.deepEqual(values, ['require', 'verify-full', 'verify-ca']);
});

test('reads a Neon connection string into the form fields', () => {
  const { parseConnectionString } = load().module.internals;
  assert.deepEqual(
    JSON.parse(JSON.stringify(parseConnectionString(
      `postgresql://neondb_owner:npg_a%2Fb@${POOLED}/neondb?sslmode=require&channel_binding=require`,
    ))),
    {
      host: POOLED,
      port: 5432,
      database: 'neondb',
      pooled: true,
      sslmode: 'require',
      channelBinding: true,
      endpointOption: false,
      username: 'neondb_owner',
      password: 'npg_a/b',
    },
  );
  const psql = parseConnectionString(`psql 'postgres://alex:pw@${DIRECT}:5433/app?sslmode=verify-full&options=endpoint%3Dep-cool-darkness-123456'`);
  assert.equal(psql.host, DIRECT);
  assert.equal(psql.port, 5433);
  assert.equal(psql.database, 'app');
  assert.equal(psql.pooled, false);
  assert.equal(psql.sslmode, 'verify-full');
  assert.equal(psql.endpointOption, true);
  assert.equal(parseConnectionString(`postgresql://u@${DIRECT}/db?sslmode=disable`).sslmode, 'require');
  assert.equal(parseConnectionString('postgresql://u@localhost:25438/neondb').sslmode, 'disable');
  assert.equal(parseConnectionString(`postgresql://u@${DIRECT}/db?channel_binding=disable`).channelBinding, false);
  assert.throws(() => parseConnectionString('mysql://u@h/db'), /starts with postgresql:\/\//);
  assert.throws(() => parseConnectionString('postgresql://'), /could not be read|no host/);
});

test('the pooled switch helpers match the main half', () => {
  const { pooledHostOf, directHostOf, isPooledHost } = load().module.internals;
  [DIRECT, POOLED, 'ep-a-b-1.c-2.eu-central-1.aws.neon.tech', 'localhost', 'db.example.com'].forEach((host) => {
    assert.equal(pooledHostOf(host), mainInternals.pooledHostOf(host), host);
    assert.equal(directHostOf(host), mainInternals.directHostOf(host), host);
    assert.equal(isPooledHost(host), mainInternals.isPooledHost(host), host);
  });
});

test('saving keeps the API key out of the saved object and puts it in the keystore', async () => {
  const { module } = load();
  const { storeLogin, emptyConnection, normalize } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  const form = { name: 'neon', username: 'u', password: 'pw', database: 'neondb', schema: 'demo', neonApiKey: ' napi_k ' };
  await storeLogin(secure, form);
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-neon': 'u',
    'db-password-neon': 'pw',
    'db-dbname-neon': 'neondb',
    'db-schema-neon': 'demo',
    'db-neon-api-key-neon': 'napi_k',
  });
  await storeLogin(secure, { ...form, neonApiKey: '' });
  assert.equal(store.has('db-neon-api-key-neon'), false);
  await storeLogin(null, form);

  const empty = emptyConnection('x');
  assert.equal(empty.database, 'neondb');
  assert.equal(empty.sslmode, 'require');
  assert.equal(empty.channelBinding, true);
  assert.equal(empty.pooled, false);
  assert.equal(empty.connectTimeout, 30);
  const saved = normalize({ ...empty, name: 'n', host: ` ${DIRECT} `, pooled: true, sslmode: 'disable', neonApiKey: 'napi_k', port: '', connectTimeout: '' });
  assert.equal(saved.host, POOLED);
  assert.equal(saved.sslmode, 'require');
  assert.equal(saved.port, 5432);
  assert.equal(saved.connectTimeout, 30);
  assert.equal('neonApiKey' in saved, false);
  assert.equal(normalize({ ...empty, host: POOLED, pooled: false }).host, DIRECT);
  assert.equal(normalize({ ...empty, host: 'localhost', sslmode: 'disable' }).sslmode, 'disable');
});
