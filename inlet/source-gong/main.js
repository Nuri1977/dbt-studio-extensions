'use strict';
// Main half of the Gong source for Rosetta Inlet. The connector is a config
// file (connector.json) that the Inlet core's connector engine runs, with read
// hooks (hooks.js) for the lists that Gong answers with HTTP 404 when nothing
// matches; the core (rosetta-studio.inlet) 0.2.0 or later must be installed
// and switched on first.

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || typeof inlet.registerConfigSource !== 'function') {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.2.0 or later is not running. Install or update it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerConfigSource(require('./connector.json'), { hooks: require('./hooks'), baseDir: __dirname }));
};

exports.deactivate = () => {};
