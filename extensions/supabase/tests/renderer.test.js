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

test("defines rosetta-studio.supabase with Studio's shared libraries", () => {
  const { defined } = load();
  assert.equal(defined.id, 'rosetta-studio.supabase');
  assert.deepEqual([...defined.deps], ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api']);
});

test('registers the tile with the same descriptor as the main half', () => {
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
  assert.equal(ui.listDetails({ host: 'h', port: 1234, database: 'shop' }), 'h:1234/shop');
  assert.equal(ui.listDetails({ host: 'p', mode: 'transaction' }), 'p:6543/postgres (transaction pooler)');
  assert.equal(ui.listDetails({ host: 'p', port: 5432, mode: 'session' }), 'p:5432/postgres (session pooler)');
  assert.deepEqual([...ui.envFields], ['dbname', 'schema']);
  assert.equal(ui.envFieldValue({}, 'dbname'), 'postgres');
  assert.equal(ui.envFieldValue({ schema: 'marts' }, 'schema'), 'marts');
  assert.equal(ui.envFieldValue({}, 'other'), '');
});

test('the form shows the connection string, mode, server fields, schema picker and system-schema switch', () => {
  const { module } = load();
  let Form;
  module.activate({
    connections: { register: (item) => { Form = item.ui.Form; } },
    ipc: { invoke: async () => ({ ok: true, items: [] }) },
  });
  const fresh = Form({ onCancel() {}, suggestedName: 'x' });
  ['Connection Name', 'Connection string (optional)', 'Connection mode', 'Host', 'Port', 'Database', 'User', 'Password', 'SSL mode', 'Schema', 'Show Supabase system schemas'].forEach((label) =>
    assert.ok(labels(fresh).includes(label), label),
  );
  ['List schemas', 'Fill in', 'Test Connection'].forEach((text) => assert.ok(texts(fresh).includes(text), text));
  assert.ok(!texts(fresh).some((t) => /^Transaction pooler:/.test(t)));
  const edited = Form({
    onCancel() {},
    connection: { id: '1', connection: { type: 'supabase', name: 'cloud', host: 'aws-0-x.pooler.supabase.com', sslmode: 'require', mode: 'transaction', port: 6543 } },
  });
  const values = {};
  walk(edited, (node) => node.props && ['SSL mode', 'Connection mode'].includes(node.props.label) && (values[node.props.label] = node.props.value));
  assert.deepEqual(values, { 'SSL mode': 'require', 'Connection mode': 'transaction' });
  assert.ok(texts(edited).some((t) => /^Transaction pooler: .*session pooler \(port 5432\)/.test(t)));
  assert.ok(texts(edited).length > 0);
});

test('a Supabase host turns on TLS and a pooler mode; a mode change moves a default port', () => {
  const { module } = load();
  const { adjust, emptyConnection } = module.internals;
  const start = emptyConnection('x');
  const cloud = adjust(start, 'host', 'aws-0-eu-central-1.pooler.supabase.com');
  assert.equal(cloud.sslmode, 'require');
  assert.equal(cloud.mode, 'session');
  assert.equal(adjust(start, 'host', 'db.abcdefghijklmnopqrst.supabase.co').mode, 'direct');
  assert.equal(adjust(start, 'host', 'db.abcdefghijklmnopqrst.supabase.co').sslmode, 'require');
  assert.equal(adjust(start, 'host', '127.0.0.1').sslmode, 'disable');
  assert.equal(adjust({ ...start, sslmode: 'verify-full' }, 'host', 'x.supabase.com').sslmode, 'verify-full');
  assert.equal(adjust(cloud, 'mode', 'transaction').port, 6543);
  assert.equal(adjust({ ...cloud, mode: 'transaction', port: 6543 }, 'mode', 'session').port, 5432);
  assert.equal(adjust({ ...start, port: 54322 }, 'mode', 'session').port, 54322);
});

test('a parsed connection string fills the form, without a placeholder password; the string is not saved', () => {
  const { module } = load();
  const { applyParsed, emptyConnection, normalize } = module.internals;
  const { parseConnectionString } = require('../main.js').internals;
  const fields = parseConnectionString('postgresql://postgres.abcdefghijklmnopqrst:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:6543/postgres');
  const form = applyParsed({ ...emptyConnection(''), password: 'typed' }, fields);
  assert.equal(form.host, 'aws-0-eu-central-1.pooler.supabase.com');
  assert.equal(form.port, 6543);
  assert.equal(form.username, 'postgres.abcdefghijklmnopqrst');
  assert.equal(form.mode, 'transaction');
  assert.equal(form.sslmode, 'require');
  assert.equal(form.password, 'typed');
  assert.equal(form.name, 'supabase-abcdefghijklmnopqrst');
  assert.equal(applyParsed({ name: 'mine' }, { ...fields, password: 'pw' }).password, 'pw');
  assert.equal(applyParsed({ name: 'mine' }, fields).name, 'mine');
  const saved = normalize({ ...form, connectionString: 'postgresql://u:pw@h/db' });
  assert.equal('connectionString' in saved, false);
  assert.equal(saved.mode, 'transaction');
});

test('saving puts the login and the env fields where dbt reads them; normalize fills defaults', async () => {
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
  await storeLogin(secure, { name: 'local', username: 'u', password: 'pw', database: 'postgres', schema: 'demo' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'u', 'db-password-local': 'pw', 'db-dbname-local': 'postgres', 'db-schema-local': 'demo' });
  await storeLogin(secure, { name: 'local', username: 'u', password: '', database: 'postgres', schema: 'demo' });
  assert.equal(store.has('db-password-local'), false);
  await storeLogin(null, { name: 'local' });
  const empty = emptyConnection('x');
  assert.deepEqual(
    [empty.port, empty.username, empty.database, empty.schema, empty.sslmode, empty.mode, empty.showSystemSchemas],
    [5432, 'postgres', 'postgres', 'public', 'disable', 'direct', false],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalize({ name: 'n', host: ' aws-0-x.pooler.supabase.com ', port: '', database: '', schema: ' ', username: ' postgres.abcdefghijklmnopqrst ' }))),
    { name: 'n', type: 'supabase', host: 'aws-0-x.pooler.supabase.com', port: 5432, database: 'postgres', schema: 'public', username: 'postgres.abcdefghijklmnopqrst', sslmode: 'require', mode: 'session', showSystemSchemas: false },
  );
  assert.equal(normalize({ host: 'localhost', mode: 'transaction' }).port, 6543);
  assert.equal(normalize({ host: 'localhost', showSystemSchemas: true }).showSystemSchemas, true);
});
