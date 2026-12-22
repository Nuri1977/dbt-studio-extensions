// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Objects made inside the vm have another Object prototype: compare as JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));

const load = () => {
  let factory = null;
  let id = null;
  const window = { rosettaStudio: { define: (name, _deps, fn) => { id = name; factory = fn; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), { window, encodeURIComponent });
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  };
  const Mui = new Proxy({}, { get: (_target, name) => String(name) });
  const Router = { useNavigate: () => () => {} };
  return { id, module: factory(React, Mui, Router, {}) };
};

test('the UI half registers the Opteryx tile with its form', () => {
  const { id, module } = load();
  assert.equal(id, 'rosetta-studio.opteryx');
  const registered = [];
  module.activate({ connections: { register: (definition) => registered.push(definition) } });
  assert.equal(registered.length, 1);
  const [entry] = registered;
  assert.equal(entry.descriptor.type, 'opteryx');
  assert.equal(entry.descriptor.capabilities.dbt, false);
  assert.match(entry.ui.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(typeof entry.ui.Form, 'function');
  assert.deepEqual(plain(entry.ui.envFields), []);
  assert.equal(entry.ui.listDetails({ dataPath: '/data/shop', schemaName: 'shop' }), '/data/shop (shop)');
  assert.equal(entry.ui.listDetails({ dataPath: '/data/shop' }), '/data/shop');
});

test('the icon is the logo in assets/logo.svg', () => {
  const { module } = load();
  const registered = [];
  module.activate({ connections: { register: (definition) => registered.push(definition) } });
  const svg = fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo.svg'), 'utf8');
  const fromIcon = Buffer.from(registered[0].ui.icon.split(',')[1], 'base64').toString('utf8');
  assert.equal(fromIcon, svg);
});

test('the form has the data folder, the samples switch, and advanced schema name and Python', () => {
  const { module } = load();
  const { FIELDS } = module.internals;
  assert.deepEqual(plain(FIELDS.map((f) => [f.name, Boolean(f.advanced)])), [
    ['dataPath', false],
    ['showSamples', false],
    ['schemaName', true],
    ['pythonPath', true],
  ]);
});

test('saving trims the fields and keeps the samples switch on by default', () => {
  const { toSave } = load().module.internals;
  assert.deepEqual(plain(toSave({ name: 'files', dataPath: ' /data ', schemaName: ' shop ', pythonPath: '' })), {
    name: 'files',
    type: 'opteryx',
    dataPath: '/data',
    schemaName: 'shop',
    pythonPath: '',
    showSamples: true,
  });
  assert.equal(toSave({ dataPath: '/d', showSamples: false }).showSamples, false);
});

test('the form refuses what the bridge would refuse', () => {
  const { problemOf } = load().module.internals;
  assert.match(problemOf({ dataPath: '' }), /Data folder is required/);
  assert.match(problemOf({ dataPath: '/d', schemaName: 'a b' }), /letters, digits/);
  assert.match(problemOf({ dataPath: '/d', schemaName: 'samples' }), /kept for the sample datasets/);
  assert.equal(problemOf({ dataPath: '/d', schemaName: 'shop' }), null);
});

test('the form renders for a new and for a saved connection', () => {
  const { module } = load();
  const studio = {
    useGetConnections: () => ({ data: [] }),
    useConnectionNameValidation: () => ({ validateName: () => ({ isValid: true }) }),
    useConfigureConnection: () => ({ mutate: () => {}, isLoading: false }),
    useUpdateConnection: () => ({ mutate: () => {}, isLoading: false }),
    useTestConnection: () => ({ mutate: () => {}, isLoading: false }),
    ConnectionHeader: 'ConnectionHeader',
  };
  // Load again with a studio stand-in that has the hooks.
  let factory = null;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), {
    window: { rosettaStudio: { define: (_n, _d, fn) => { factory = fn; } } },
  });
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  };
  const mod = factory(React, new Proxy({}, { get: (_t, n) => String(n) }), { useNavigate: () => () => {} }, studio);
  const registered = [];
  mod.activate({ connections: { register: (d) => registered.push(d) } });
  const { Form } = registered[0].ui;
  const text = (node) => JSON.stringify(node);
  const fresh = Form({ onCancel: () => {}, suggestedName: 'files' });
  assert.match(text(fresh), /Data folder/);
  assert.match(text(fresh), /Test Connection/);
  const saved = Form({ onCancel: () => {}, connection: { id: 'c1', connection: { type: 'opteryx', name: 'shop', dataPath: '/data/shop' } } });
  assert.match(text(saved), /\/data\/shop/);
  assert.ok(module);
});
