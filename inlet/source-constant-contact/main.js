'use strict';
// Main half of the Constant Contact source for Rosetta Inlet. The connector
// is a config file (connector.json) that the Inlet core's connector engine
// runs, with a sign-in hook (hooks.js) that keeps Constant Contact's newest
// refresh token in Studio's keystore and a template hook for its next-page
// links; the core (rosetta-studio.inlet) 0.2.0 or later must be installed
// and switched on first.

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
