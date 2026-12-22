// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { descriptor: mainDescriptor, PROVIDERS: mainProviders } = require('../main.js').internals;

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

test("defines rosetta-studio.cloudmysql with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.cloudmysql');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor and provider defaults as the main half', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (item) => registered.push(item) } });
  assert.equal(registered.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), JSON.parse(JSON.stringify(mainDescriptor)));
  const { ui } = registered[0];
  assert.equal(
    Buffer.from(ui.icon.split(',')[1], 'base64').equals(fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'))),
    true,
  );
  assert.equal(ui.listDetails({ provider: 'aws', host: 'h', port: 1234, database: 'shop' }), 'AWS · h:1234/shop');
  assert.equal(ui.listDetails({ host: 'h', database: 'demo' }), 'MySQL · h:3306/demo');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  // MySQL has no schemas inside a database: dbname and schema are both the database.
  assert.equal(ui.envFieldValue({ database: 'shop' }, 'dbname'), 'shop');
  assert.equal(ui.envFieldValue({ database: 'shop' }, 'schema'), 'shop');
  assert.equal(ui.envFieldValue({}, 'dbname'), '');
  const { PROVIDERS } = module.internals;
  Object.keys(mainProviders).forEach((id) => {
    ['sslmode', 'caSource', 'hostHint'].forEach((key) => assert.equal(PROVIDERS[id][key], mainProviders[id][key], `${id}.${key}`));
    assert.deepEqual([...PROVIDERS[id].auth], mainProviders[id].auth);
  });
});

const formOf = () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [], notes: [] }) },
  });
  return Form;
};

test('the form: provider, server, sign-in, TLS and the server check', () => {
  const Form = formOf();
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Provider', 'Host', 'Port', 'Database', 'Sign-in', 'User', 'Password', 'SSL mode', 'CA certificates'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  ['List databases', 'Test Connection', 'Check server'].forEach((t) => assert.ok(texts(fresh).includes(t), t));
  assert.ok(!texts(fresh).includes('Get a token for dbt'));
  assert.ok(!labels(fresh).includes('CA file'));
  assert.ok(!labels(fresh).includes('Schema'));
  assert.ok(!texts(fresh).includes('List schemas'));
});

test('the form shows the fields of each token sign-in and the token button', () => {
  const Form = formOf();
  const iam = Form({ onCancel() {}, connection: { id: '1', connection: { type: 'cloudmysql', name: 'rds', provider: 'aws', host: 'h', auth: 'aws-iam' } } });
  ['AWS region', 'Access key ID', 'Secret access key', 'Session token', 'AWS profile'].forEach((label) => assert.ok(labels(iam).includes(label), label));
  assert.ok(!labels(iam).includes('Password'));
  assert.ok(texts(iam).includes('Get a token for dbt'));
  const gcp = Form({
    onCancel() {},
    connection: { id: '2', connection: { type: 'cloudmysql', name: 'sql', provider: 'gcp', host: '34.1.2.3', auth: 'gcp-iam', sslmode: 'VERIFY_CA', caSource: 'file' } },
  });
  assert.ok(labels(gcp).includes('gcloud program'));
  assert.ok(labels(gcp).includes('CA file'));
  const azure = Form({ onCancel() {}, connection: { id: '3', connection: { type: 'cloudmysql', name: 'az', provider: 'azure', host: 'h', auth: 'azure-entra' } } });
  assert.ok(labels(azure).includes('az program'));
  // A sign-in the provider does not offer falls back to a password.
  const mixed = Form({ onCancel() {}, connection: { id: '4', connection: { type: 'cloudmysql', name: 'm', provider: 'azure', host: 'h', auth: 'aws-iam' } } });
  assert.ok(labels(mixed).includes('Password'));
});

test('picking a provider sets its TLS defaults; saving keeps AWS secrets out of the saved connection', async () => {
  const { module } = load();
  const { withProvider, normalize, forStorage, storeLogin, emptyConnection } = module.internals;
  const empty = emptyConnection('x');
  assert.equal(empty.provider, 'aws');
  assert.equal(empty.sslmode, 'VERIFY_IDENTITY');
  assert.equal(empty.port, 3306);
  assert.equal(empty.caSource, 'aws-rds');
  const gcp = withProvider({ ...empty, auth: 'aws-iam' }, 'gcp');
  assert.equal(gcp.sslmode, 'VERIFY_CA');
  assert.equal(gcp.caSource, 'file');
  assert.equal(gcp.auth, 'password');
  assert.equal(withProvider({ ...empty, auth: 'aws-iam' }, 'other').auth, 'aws-iam');

  const form = { ...empty, name: 'rds', host: ' h ', port: '', database: ' shop ', auth: 'aws-iam', password: 'old', awsAccessKeyId: ' AKID ', awsSecretAccessKey: 'sec', awsSessionToken: 'ses' };
  const sent = normalize(form);
  assert.equal(sent.host, 'h');
  assert.equal(sent.port, 3306);
  assert.equal(sent.database, 'shop');
  assert.equal(sent.password, '');
  assert.equal(sent.awsAccessKeyId, 'AKID');
  assert.equal(sent.awsSecretAccessKey, 'sec');
  const stored = forStorage(form);
  assert.equal('awsSecretAccessKey' in stored, false);
  assert.equal('awsSessionToken' in stored, false);

  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
    setConnectionField: async (field, value, name) => store.set(`db-${field}-${name}`, value),
    deleteConnectionField: async (field, name) => store.delete(`db-${field}-${name}`),
  };
  store.set('db-password-rds', 'old');
  await storeLogin(secure, sent);
  assert.deepEqual(Object.fromEntries(store), {
    'db-user-rds': 'admin',
    'db-dbname-rds': 'shop',
    'db-schema-rds': 'shop',
    'db-aws-secret-rds': 'sec',
    'db-aws-session-rds': 'ses',
  });
  await storeLogin(secure, normalize({ ...form, auth: 'password', password: 'pw' }));
  assert.equal(store.get('db-password-rds'), 'pw');
  assert.equal(store.has('db-aws-secret-rds'), false);
  await storeLogin(null, { name: 'x' });
});
