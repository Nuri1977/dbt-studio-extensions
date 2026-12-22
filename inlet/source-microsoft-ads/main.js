'use strict';
// Main half of the Microsoft Advertising source for Rosetta Inlet. The
// connector is a config file (connector.json) that the Inlet core's connector
// engine runs, with hooks (hooks.js) for the sign-in, which keeps Microsoft's
// newest refresh token in Studio's keystore, and for the API's POST calls and
// asynchronous reports; the core (rosetta-studio.inlet) 0.2.0 or later must be
// installed and switched on first.

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || typeof inlet.registerConfigSource !== 'function') {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.2.0 or later is not running. Install or update it and switch it on, then switch this extension on again.');
  }
  const hooks = require('./hooks');
  hooks.useKeystore(api.studio && api.studio.SecureStorageService);
  api.subscriptions.push(inlet.registerConfigSource(require('./connector.json'), { hooks, baseDir: __dirname }));
};

exports.deactivate = () => {};
