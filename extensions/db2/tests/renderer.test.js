// The UI half loaded the way Studio's loader does (window.rosettaStudio.define),
// with stand-ins for React, MUI and @rosetta/studio-api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const load = () => {
  let factory = null;
  const window = { rosettaStudio: { define: (_id, _deps, fn) => { factory = fn; } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), { window, encodeURIComponent });
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  };
  const Mui = new Proxy({}, { get: (_target, name) => String(name) });
  const Router = { useNavigate: () => () => {} };
  return { module: factory(React, Mui, Router, {}) };
};

test('saving puts the user name and password where dbt reads them (Studio keystore)', async () => {
  const { module } = load();
  const { storeLogin } = module.internals;
  const store = new Map();
  const secure = {
    setDatabaseUsername: async (value, name) => store.set(`db-user-${name}`, value),
    deleteDatabaseUsername: async (name) => store.delete(`db-user-${name}`),
    setDatabasePassword: async (value, name) => store.set(`db-password-${name}`, value),
    deleteDatabasePassword: async (name) => store.delete(`db-password-${name}`),
  };
  await storeLogin(secure, { name: 'local', username: 'sa', password: 'pw' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'sa', 'db-password-local': 'pw' });
  await storeLogin(secure, { name: 'local', username: 'sa', password: '' });
  assert.deepEqual(Object.fromEntries(store), { 'db-user-local': 'sa' });
  await storeLogin(null, { name: 'local' });
});
