'use strict';
// Main half of the Azure DevOps source for Rosetta Inlet. The connector is
// a config file (connector.json) that the Inlet core's connector engine runs,
// with hooks for the organization name, the project list and work items,
// which are found with a WIQL query (hooks.js);
// the core (rosetta-studio.inlet) 0.2.0 or later must be installed and switched
// on first.

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || typeof inlet.registerConfigSource !== 'function') {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.2.0 or later is not running. Install or update it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerConfigSource(require('./connector.json'), { hooks: require('./hooks'), baseDir: __dirname }));
};

exports.deactivate = () => {};
