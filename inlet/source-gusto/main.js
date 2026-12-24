'use strict';
// Main half of the Gusto source for Rosetta Inlet. The connector is a config
// file (connector.json) that the Inlet core's connector engine runs, with
// hooks (hooks.js) for the OAuth sign-in, which keeps the refresh token Gusto
// replaces on every refresh in Studio's keystore, and for finding the
// token's company; the core (rosetta-studio.inlet) 0.2.0 or later must be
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
