'use strict';
// Main half of the MongoDB source for Rosetta Inlet. It plugs into the Inlet
// core (rosetta-studio.inlet), which must be installed and switched on first.
// It has its own MongoDB driver, so it needs no other extension.

const { createMongoDBSource } = require('./lib/mongodbSource');

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || inlet.apiVersion !== 1 || !inlet.kit) {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.1.0 or later is not running. Install it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerSource(createMongoDBSource(inlet)));
};

exports.deactivate = () => {};
