'use strict';
// Main half of the Productboard source for Rosetta Inlet. The connector is
// a config file (connector.json) that the Inlet core's connector engine runs,
// with three small template hooks (hooks.js): the JSON body of an entity
// search, the page cursor of a next-page link, and a relationship's target.
// The core (rosetta-studio.inlet) 0.2.0 or later must be installed and
// switched on first.

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || typeof inlet.registerConfigSource !== 'function') {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.2.0 or later is not running. Install or update it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerConfigSource(require('./connector.json'), { hooks: require('./hooks'), baseDir: __dirname }));
};

exports.deactivate = () => {};
